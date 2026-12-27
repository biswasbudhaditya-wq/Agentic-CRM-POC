"""Inline invoice reads and Advisor composition; no trusted writes or new model tools."""
from copy import deepcopy
from datetime import date, datetime, timezone
from decimal import Decimal
import re
from time import monotonic
from uuid import UUID, uuid4

from .billing_crm import InvoicePage, InvoiceDetail, InvalidBillingResponse
from .crm_client import CrmInvalidResponse
from .product_advisor import AdvisorError, validate_needs
from .catalog_lookup import catalog_references, catalog_terms, catalog_match


def fail(code, message, status=409):
    raise AdvisorError(status, code, message)


def invoice_query(text):
    if re.search(r'\b(draft|unfinalized|amount due|outstanding|balance|payment|paid|refund|credit status)\b',text,re.I):
        fail('INVOICE_FIELD_UNSUPPORTED','Only finalized invoice totals and recorded charges are supported. Draft invoices, outstanding balances, payments and refund/credit status cannot be inferred.',422)
    if re.search(r'\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b',text,re.I):
        fail('INVOICE_SELECTION_REQUIRED','Use a supported public invoice reference or absolute month and year; arbitrary invoice IDs are not accepted.',422)
    refs = list(dict.fromkeys(re.findall(r'\b(?:P2-)?INV-[A-Z0-9-]+\b', text.upper())))
    periods = list(dict.fromkeys(re.findall(r'\b(20\d{2})-(0[1-9]|1[0-2])(?:-01)?\b', text)))
    months = 'january february march april may june july august september october november december'.split()
    for month, year in re.findall(r'\b('+'|'.join(m+'|'+m[:3] for m in months)+r')\s+(20\d{2})\b',text,re.I):
        periods.append((year, str(next(i+1 for i,m in enumerate(months) if m.startswith(month.lower()))).zfill(2)))
    periods=list(dict.fromkeys(periods))
    unscoped=re.sub(r'\b(?:CRM|BA)-\d{6}\b','',text,flags=re.I)
    if not refs and not periods and re.search(r'\d',unscoped):
        fail('INVOICE_SELECTION_REQUIRED','Specify an exact supported invoice reference or absolute month/year. Numeric invoice selectors and charge filters are not inferred.',422)
    incomplete_month=re.search(r'\b(?:'+'|'.join(m+'|'+m[:3] for m in months)+r')\b',text,re.I) and not periods
    if len(refs)>1 or len(periods)>1 or incomplete_month or re.search(r'\b20\d{2}-\d{2}-(?!01\b)\d{2}\b',text) or re.search(r'\b(previous|last month|this month|yesterday|20\d{2})\b',text,re.I) and not periods and not refs:
        fail('INVOICE_SELECTION_REQUIRED','Specify one exact invoice reference or an absolute month and year. Relative/ambiguous periods are not inferred.',422)
    return {'reference':refs[0] if refs else None, 'period': '-'.join(periods[0])+'-01' if periods else None,
            'list':bool(re.search(r'\b(list|all|history)\b',text,re.I))}


class ContextualCommercial:
    def _domain_budget(self, session, run):
        self._working(session,run)
        remaining=run.deadline-monotonic()
        if remaining<=0 or run.reads>=8:fail('READ_LIMIT','Assistance reached its read/time limit.',504)
        if run.steps and run.total_reads+run.reads>=16:fail('PLAN_LIMIT','The linked request reached its total read budget.',504)
        return min(3,remaining)

    def _billing_read(self,session,run,trace,method,*args):
        # Only this account's list/detail APIs are exposed. No comparison, audit or payment tool.
        if method not in {'invoice_page','invoice_detail'}:fail('READ_NOT_ALLOWED','Invoice read not allowed.',403)
        with session.lock:
            timeout=self._domain_budget(session,run);run.reads+=1
            customer,account=session.selected_customer_id,session.selected_account_id
        value=getattr(self.billing,method)(customer,account,*args,session=session.reference,trace=trace,step=str(uuid4()),timeout=timeout)
        with session.lock:
            self._working(session,run)
            if monotonic()>run.deadline:fail('READ_LIMIT','Invoice read exceeded its deadline.',504)
        value=(InvoicePage if method=='invoice_page' else InvoiceDetail).model_validate(value.model_dump() if hasattr(value,'model_dump') else value)
        items=value.items if method=='invoice_page' else [value]
        if any(x.customerId!=str(customer) or x.accountId!=str(account) for x in items):raise InvalidBillingResponse
        if method=='invoice_detail' and value.id!=str(args[0]):raise InvalidBillingResponse
        return value.model_dump()

    def _invoice_detail(self,session,run,trace,item):
        value=self._billing_read(session,run,trace,'invoice_detail',item['id'])
        if any(value[k]!=item[k] for k in item):fail('INVOICE_CHANGED','Invoice changed since selection. Reload its list.')
        repeated=self._billing_read(session,run,trace,'invoice_detail',item['id'])
        if repeated!=value:fail('INVOICE_CHANGED','Invoice changed during this read. No mixed evidence is shown.')
        answers=[]
        for category,pattern in [('ROAMING_USAGE',r'\broaming\b'),('DISCOUNT',r'\bdiscounts?\b'),('RECURRING',r'\b(recurring|rental)\b'),('OTHER',r'\bother charges?\b')]:
            if re.search(pattern,run.message,re.I):
                lines=[x for x in value['lines'] if x['category']==category]
                answers.append({'label':category+' recorded subtotal','amount':f'{sum((Decimal(x["amount"]) for x in lines),Decimal(0)):.2f}' if lines else None,
                                'currency':'INR','lineIds':[x['id'] for x in lines],
                                'note':'Signed sum of these recorded invoice lines, not a causal explanation.' if lines else 'No category lines are recorded. This does not establish zero usage or an unbilled charge.'})
        if re.search(r'\btax(?:es)?\b',run.message,re.I):
            answers.append({'label':'Separate tax breakdown','amount':None,'currency':'INR','lineIds':[],
                            'note':'The historical invoice API does not expose a separate tax split. No tax is inferred from current catalog rates.'})
        with session.lock:
            self._working(session,run);run.state,run.offers='COMPLETED',{}
            self._card(run,'Invoice '+value['invoiceRef'],'Finalized historical invoice and signed recorded charges. Total is not amount due or proof of payment. Tax split, rating rationale, payments, credits and refunds are unavailable unless explicitly recorded as invoice lines.',kind='INVOICE_DETAIL',data={'invoice':value,'chargeAnswers':answers})

    def _invoices(self,session,run,trace,cursor=None):
        if run.invoice_query is None:run.invoice_query=invoice_query(run.message)
        query=run.invoice_query
        page=self._billing_read(session,run,trace,'invoice_page',20,cursor)
        items=page['items']
        if query['reference']:items=[x for x in items if x['invoiceRef'].upper()==query['reference']]
        if query['period']:items=[x for x in items if x['periodStart']==query['period']]
        exact=bool(query['reference'] or query['period'])
        if items and not query['list']:
            if len(items)==1 or not exact:return self._invoice_detail(session,run,trace,items[0])
        # Never substitute latest when an explicit period/ref wasn't found on the current page.
        with session.lock:
            self._working(session,run);run.state,run.offers='COMPLETED',{}
            self._card(run,'Finalized invoices' if items else 'No matching finalized invoice on this page',
                'Choose a recorded invoice. No latest invoice was substituted for an explicit selection.' if exact else 'Only finalized invoices in the verified account are listed.',kind='INVOICE_LIST',data={'items':items,'nextCursor':page['nextCursor']})
            if items:self._offer(run,'READ_INVOICE','View invoice',[{'label':x['invoiceRef']+' · '+x['periodStart'],'invoice':x} for x in items])
            if page['nextCursor']:
                if page['nextCursor'] in run.invoice_seen:raise InvalidBillingResponse
                run.invoice_seen.add(page['nextCursor'])
                self._offer(run,'MORE_INVOICES','Search older invoices',payload=page['nextCursor'])

    def _invoice_action(self,session,run,trace,kind,chosen,offered):
        if kind=='READ_INVOICE':return self._invoice_detail(session,run,trace,chosen['invoice'])
        return self._invoices(session,run,trace,offered['payload'])

    def _catalog(self,session,run,trace,cursor=None):
        refs=catalog_references(run.message)
        queries=[catalog_terms(part) for part in re.split(r'\b(?:and|versus|vs)\b',run.message,flags=re.I)]
        if len(refs)>2 or not refs and len(queries)>2:
            fail('CATALOG_SELECTION_REQUIRED','Compare at most two named catalog products at a time.',422)
        browsing=not refs and not any(queries)
        if cursor and not browsing:fail('CATALOG_SELECTION_REQUIRED','Start a new named product lookup.',422)
        as_of=cursor.get('asOf') if cursor else None
        filters={'limit':'20','lifecycle':'ACTIVE','asOf':as_of or datetime.now(timezone.utc).date().isoformat()}
        revision=cursor['revision'] if cursor else None
        token=cursor['cursor'] if cursor else None
        items=[];seen=set();seen_ids=set()
        for _ in range(1 if browsing else 4):
            request={**filters,**({'catalogRevision':revision} if revision else {}),**({'cursor':token} if token else {})}
            with session.lock:timeout=self._domain_budget(session,run);run.reads+=1
            status,page=self.crm.catalog_offerings(request,session.reference,trace,timeout=timeout)
            with session.lock:self._working(session,run)
            if status!=200:fail('CATALOG_UNAVAILABLE','Published catalog is unavailable or changed. Retry this read explicitly.',422)
            if not isinstance(page.get('catalogRevision'),str) or not page['catalogRevision'] or not isinstance(page.get('items'),list) or len(page['items'])>20 or not (page.get('nextCursor') is None or isinstance(page['nextCursor'],str) and 0<len(page['nextCursor'])<=2048):raise CrmInvalidResponse
            if revision is not None and page['catalogRevision']!=revision:raise CrmInvalidResponse
            revision=page['catalogRevision']
            for item in page['items']:
                UUID(item['id'])
                if item['id'] in seen_ids or not isinstance(item.get('offeringRef'),str) or not isinstance(item.get('name'),str) or not isinstance(item.get('charges'),list) or not isinstance(item.get('characteristics'),dict) or item.get('catalogRevision')!=revision or item.get('lifecycle')!='ACTIVE':raise CrmInvalidResponse
                seen_ids.add(item['id'])
                if browsing or any(catalog_match(item,refs,terms) for terms in queries):items.append(item)
            token=page['nextCursor']
            if browsing or token is None:break
            if token in seen:raise CrmInvalidResponse
            seen.add(token)
        else:fail('CATALOG_SEARCH_LIMIT','The bounded catalog search is incomplete. Refine the product name or use the manual catalog; absence has not been established.',422)
        if len(items)>20:fail('CATALOG_SELECTION_REQUIRED','Several catalog definitions matched. Refine the product name or reference.',422)
        page={'catalogRevision':revision,'items':items,'nextCursor':token if browsing else None}
        missing=[ref for ref in refs if not any(item['offeringRef'].upper()==ref for item in items)]
        title='No active catalog product matched' if not items else 'Catalog comparison' if len(refs)>1 or len(queries)>1 else 'Published product details' if not browsing else 'General catalog facts'
        summary='Published definitions only. No personal eligibility, resource availability or activation is established. Prices below are catalog net charges with published tax rates, not a configured gross quotation.'
        if any(item['characteristics'].get('familyGroupRef') for item in items):summary+=' Family data is a shared group pool; primary/member definitions are components, not standalone offers.'
        if missing:summary+=' No active definition matched: '+', '.join(missing)+'.'
        if not refs and not browsing and len(items)>1:summary+=' Multiple definitions match; specify the exact product name/reference to narrow the inquiry.'
        with session.lock:
            self._working(session,run)
            if monotonic()>run.deadline:fail('READ_LIMIT','Catalog read exceeded its deadline.',504)
            run.state,run.offers='COMPLETED',{}
            self._card(run,title,summary,kind='CATALOG_FACTS',data=page)
            if page['nextCursor']:self._offer(run,'MORE_CATALOG','Load more offerings',payload={'cursor':page['nextCursor'],'revision':revision,'asOf':filters['asOf']})

    def _product_card(self,session,run,value):
        self._working(session,run)
        if monotonic()>run.deadline:fail('READ_LIMIT','Product advice reached its turn deadline.',504)
        current=self.advisor._current(session,value['runId'],value['version'],run.context)
        if self.advisor._response(current,value['correlationId'])!=value:
            fail('STALE_ADVISORY','The advisory result changed before publication. Review its current version.')
        run.advisory_binding=(value['runId'],value['version']);run.awaiting=None
        run.state,run.offers='NEEDS_REVIEW',{}
        run.mode='AI_ASSISTED' if value['executionMode']=='AI_ASSISTED' else 'DETERMINISTIC'
        kind='PRODUCT_RESULTS' if value['status'] in {'RECOMMENDED','NO_MATCH','PARTIAL'} else 'PRODUCT_NEEDS'
        loading=value['reason']=='MODEL_LOADING'
        self._card(run,'Product advice · '+('AI model is still loading' if loading else value['status'].replace('_',' ')),
            ('The AI model is still loading. Your explicit needs are retained below. Retry AI preparation explicitly or review and confirm these needs to use deterministic matching. No quote or order is created.' if loading else 'Review the complete needs below. Confirmation means the stated INR cap includes tax, data is a minimum, and all displayed mandatory/optional requirements are accurate. No quote or order is created.') if kind=='PRODUCT_NEEDS' else
            'Core-verified eligible configurations from a bounded search. No global best-plan, availability or activation guarantee. Corrections require a new needs review; quotes remain an explicit action in the existing quote workflow.',kind=kind,data={'advisory':deepcopy(value),'catalogRevision':value['evidence']['catalogRevision']})
        self._offer(run,'CONFIRM_NEEDS','Confirm needs and find plans',payload=run.advisory_binding)
        if loading and not current.confirmed:
            self._offer(run,'RETRY_PRODUCT_PREPARATION','Retry AI product preparation',payload={'binding':run.advisory_binding,'message':run.product_message or run.message})

    def _product_engine(self,session,run):
        from .product_advisor import ProductAdvisor
        from .contextual_investigations import ScopedModel
        def checked():
            with session.lock:
                self._working(session,run)
                return max(0,run.deadline-monotonic())
        def loading():
            with session.lock:
                checked()
                self._card(run,'AI model is loading','Your product request is retained while the local AI model prepares.',data={'code':'MODEL_LOADING','nextStep':'Please wait. No matching, quote or order has started.'})
        engine=ProductAdvisor(self.crm,ScopedModel(self,session,run,self.advisor._model,{'submit_needs'}),readiness_model=self.advisor._model)
        return engine,checked,loading

    def _retry_product(self,session,run,trace,payload):
        with session.lock:
            self._working(session,run)
            binding=tuple(payload['binding'])
            if binding!=run.advisory_binding:fail('STALE_ADVISORY','Product needs changed. Review the current version.')
            current=self.advisor._current(session,*binding,run.context)
            if current.confirmed or current.status!='INCONCLUSIVE' or current.reason!='MODEL_LOADING':
                fail('STALE_ADVISORY','AI preparation is no longer awaiting retry. Review the current needs.')
        engine,checked,loading=self._product_engine(session,run)
        value=engine.answer(session,*binding,run.context,payload['message'],None,trace,guard=checked,on_loading=loading,preserve_partial_budget=True)
        with session.lock:self._product_card(session,run,value)

    def _product(self,session,run,trace,*,resume=False):
        with session.lock:
            self._working(session,run)
            if run.deadline-monotonic()<8:fail('READ_LIMIT','Not enough turn budget remains for extraction. Start again with verified scope.',504)
            current=session.advisory
            if current and not run.advisory_ack and run.advisory_binding is None:
                run.state,run.offers='NEEDS_DETAILS',{}
                self._card(run,'An advisory already exists','Resume its needs or explicitly replace it with this request. Replacing invalidates dependent quote review.')
                self._offer(run,'RESOLVE_ADVISORY','Choose advisory',[{'label':'Resume existing advisory','mode':'RESUME'},{'label':'Start this new advice request','mode':'NEW'}],payload=(current.id,current.version))
                return
            if run.advisory_binding or resume:
                current=self.advisor._current(session,*run.advisory_binding,run.context)
                return self._product_card(session,run,self.advisor._response(current,trace))
            self.before_selection(session,trace)
        engine,checked,loading=self._product_engine(session,run)
        value=engine.start(session,run.context,run.product_message or run.message,None,trace,preserve_partial_budget=True,guard=checked,on_loading=loading)
        with session.lock:self._product_card(session,run,value)

    def _confirm_product(self,session,run,trace,needs,binding):
        with session.lock:
            self._working(session,run)
            if run.deadline-monotonic()<6:fail('READ_LIMIT','Not enough turn budget remains for matching.',504)
            if tuple(binding)!=run.advisory_binding:fail('STALE_ADVISORY','Needs changed. Review again.')
            current=self.advisor._current(session,*run.advisory_binding,run.context)
            validated=validate_needs(needs,current.account_type,current.version+1)
            self.before_selection(session,trace)
            value=self.advisor.answer(session,current.id,current.version,run.context,None,validated,trace)
            run.advisory_binding=(value['runId'],value['version'])
            self._working(session,run)
        from .product_advisor import ProductAdvisor
        from .contextual_continuity import CommercialReads
        value=ProductAdvisor(CommercialReads(self,session,run),self.advisor._model).recommend(session,*run.advisory_binding,run.context,trace)
        with session.lock:self._product_card(session,run,value)

    def _correct_product(self,session,run,trace,text):
        # Small deterministic corrections retain every unmodified fact. Complex changes use
        # the same compact full form; no extraction of a fragment can erase other needs.
        with session.lock:
            self._working(session,run)
            current=self.advisor._current(session,*run.advisory_binding,run.context)
            needs=deepcopy(current.needs)
            budget=re.fullmatch(r'(?:make|change|set|reduce)?\s*(?:the\s+)?budget\s*(?:to|is|=)?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)[.!]?\s*',text,re.I)
            remove=re.fullmatch(r'(?:remove|drop)\s+(?:the\s+)?ott[.!]?\s*',text,re.I)
            data=re.fullmatch(r'(?:make|set|change|increase|reduce)?\s*(?:the\s+)?(?:data|it)\s*(?:to\s*)?(\d+(?:\.0{1,2})?)\s*GB(?:\s+for\s+line\s+([1-4]))?[.! ]*',text,re.I)
            ott=re.fullmatch(r'(?:make|set|change)\s+(?:the\s+)?OTT\s*(?:to\s*)?(NONE|BASIC|PREMIUM)(?:\s+for\s+line\s+([1-4]))?[.! ]*',text,re.I)
            if budget:
                from .product_advisor import _number
                amount=f'{Decimal(budget[1]):.2f}';_number(amount)
                needs['budget']={**(needs.get('budget') or {'basis':None,'hard':True}),'amount':amount}
            elif remove:
                for line in needs.get('lines',[]):line.pop('ott',None)
            elif data or ott:
                edit=data or ott;lines=needs.get('lines',[])
                at=int(edit[2])-1 if edit[2] else 0 if len(lines)==1 else -1
                if at<0 or at>=len(lines):fail('LINE_REQUIRED','Identify the exact line in the complete needs review; other line needs are retained.',422)
                if data:
                    value=int(Decimal(data[1]))
                    if not 0<=value<=1000:fail('INVALID_REQUEST','Data must be whole GB between 0 and 1000.',400)
                    lines[at]['dataGb']={**lines[at].get('dataGb',{'hard':True}),'value':value}
                else:lines[at]['ott']={**lines[at].get('ott',{'hard':True}),'value':ott[1].upper()}
            else:
                self._product_card(session,run,self.advisor._response(current,trace))
                run.cards[0]['summary']='Use the compact needs review to make this change explicitly; other captured needs are retained. No match or quote was submitted.'
                return
            self.before_selection(session,trace)
            current.version+=1;current.needs=needs;current.confirmed=False
            current.candidates=[];current.catalog_revision=None;current.status='NEEDS_CLARIFICATION'
            current.reason='CONFIRM_CHANGED_NEEDS';current.question='Review the corrected complete needs.'
            session.active_quote=None
            self._product_card(session,run,self.advisor._response(current,trace))
