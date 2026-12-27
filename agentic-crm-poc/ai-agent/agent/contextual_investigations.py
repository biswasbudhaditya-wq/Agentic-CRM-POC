"""Compose existing read-only billing/order engines with contextual scope/budgets.
No ordinary or trusted business write client is exposed to either capability.
"""
from copy import deepcopy
from decimal import Decimal
import re
from time import monotonic
from uuid import UUID,uuid4

from .billing_crm import CustomerSummary, AccountSummary, BillingUnavailable
from .billing_rules import BillingRules, SOURCE_TYPES
from .billing_investigation import BillingInvestigations, Investigation
from .billing_evidence import CRM_METHODS
from .crm_client import CrmInvalidResponse
from .order_investigation import OrderInvestigations
from .ollama_client import ModelUnavailable
from .sessions import CsrSession
from .contextual_commercial import fail

CATEGORIES={'ROAMING_USAGE':r'\broaming\b','DISCOUNT':r'\bdiscounts?\b','RECURRING':r'\b(recurring|rental|base plan)\b','OTHER':r'\bother charg\w*\b'}
ORDER_STATES={'ACKNOWLEDGED','IN_PROGRESS','HELD','FAILED','COMPLETED'}

class UnsupportedPair(Exception):pass


def billing_request(text):
    categories=[c for c,p in CATEGORIES.items() if re.search(p,text,re.I)]
    hypothetical=bool(re.search(r'\b(without|excluding|exclude|hypothetical)\b',text,re.I))
    dispute=bool(re.search(r'\b(disput\w*|wrong|incorrect|unexpected|unauthori[sz]ed|issues?|problems?|discrepanc\w*)\b',text,re.I))
    if len(categories)>1 or re.search(r'\btax(?:es)?\b',text,re.I) or (hypothetical or dispute) and not categories:return None
    objective='HYPOTHETICAL_EXCLUSION' if hypothetical else 'EVIDENCE_GAPS' if re.search(r'\b(evidence gaps?|missing evidence|unexplained)\b',text,re.I) else 'CATEGORY' if categories else 'FULL_COMPARISON'
    if objective!='FULL_COMPARISON' and re.search(r'\b(ai|agentic|model)\b',text,re.I):return None
    return {'objective':objective,'category':categories[0] if objective in {'CATEGORY','HYPOTHETICAL_EXCLUSION'} else None,
            'mode':'AGENTIC' if objective=='FULL_COMPARISON' and re.search(r'\b(ai|agentic|model)\b',text,re.I) else 'DETERMINISTIC'}


def selected_pair(text, comparison):
    """Accept only explicit selectors equal to the supported current consecutive pair."""
    refs=set(re.findall(r'\b(?:P2-)?INV-[A-Z0-9-]+\b',text.upper()))
    periods=set(y+'-'+m for y,m in re.findall(r'\b(20\d{2})-(0[1-9]|1[0-2])(?:-01)?\b',text))
    months='january february march april may june july august september october november december'.split()
    for name,year in re.findall(r'\b('+'|'.join(m+'|'+m[:3] for m in months)+r')\s+(20\d{2})\b',text,re.I):
        periods.add(year+'-'+str(next(i+1 for i,m in enumerate(months) if m.startswith(name.lower()))).zfill(2))
    named_months=re.findall(r'\b(?:'+'|'.join(m+'|'+m[:3] for m in months)+r')\b',text,re.I)
    has_month=bool(named_months)
    if (refs and not refs<={comparison.previous.invoiceRef.upper(),comparison.current.invoiceRef.upper()} or
        periods and not periods<={comparison.previous.periodStart[:7],comparison.current.periodStart[:7]} or
        has_month and not periods or re.search(r'\b(last month|this month|20\d{2}-\d{2}-(?!01\b)\d{2})\b',text,re.I) or
        re.search(r'\b20\d{2}\b',text) and not periods and not refs):raise UnsupportedPair
    if len(refs)==1 and refs!={comparison.current.invoiceRef.upper()} or len(periods)==1 and periods!={comparison.current.periodStart[:7]} or len(named_months)>len(periods):raise UnsupportedPair
    if re.search(r'\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b',text,re.I):raise UnsupportedPair


class ScopedReads:
    def __init__(self,owner,session,run,client,*,billing=False,order=None,reserve=False):
        self.owner,self.session,self.run,self.client=owner,session,run,client
        self.billing,self.order_id,self.reserve=billing,order,reserve
        self.first_comparison=None
        self.customer,self.account=str(session.selected_customer_id),str(session.selected_account_id)
    def __getattr__(self,name):
        allowed={'comparison','invoice_detail',*CRM_METHODS.values()} if self.billing else {'list_orders','get_order','get_order_diagnostic'}
        if name not in allowed:fail('READ_NOT_ALLOWED','This investigation exposes only its scoped evidence reads.',403)
        def call(*args,**kwargs):
            with self.session.lock:
                timeout=self.owner._domain_budget(self.session,self.run)
                if str(args[0])!=self.customer or name!='get_order' and (len(args)<2 or str(args[1])!=self.account):fail('READ_NOT_ALLOWED','Evidence must belong to the verified customer/account.',403)
                if self.order_id and ((name=='get_order' and str(args[1])!=self.order_id) or (name=='get_order_diagnostic' and str(args[2])!=self.order_id)):fail('READ_NOT_ALLOWED','Read only the offered order.',403)
                if self.reserve and name!='comparison' and self.run.reads>=7:raise BillingUnavailable
                self.run.reads+=1
            kwargs['timeout']=min(timeout,kwargs.get('timeout',3))
            result=getattr(self.client,name)(*args,**kwargs)
            with self.session.lock:
                self.owner._working(self.session,self.run)
                if monotonic()>self.run.deadline:fail('READ_LIMIT','Investigation reached its turn deadline.',504)
                if name=='comparison':
                    if not self.run.billing_override:selected_pair(self.run.message,result)
                    if self.first_comparison is None:self.first_comparison=deepcopy(result)
                if self.billing and name=='invoice_detail' and (result.id!=str(args[2]) or result.customerId!=self.customer or result.accountId!=self.account):raise CrmInvalidResponse
                if not self.billing and name=='get_order' and result[0]==200:
                    value=result[1]
                    if value.get('id')!=str(args[1]) or value.get('customerId')!=self.customer or value.get('accountId')!=self.account:raise CrmInvalidResponse
            return result
        return call

class ScopedModel:
    def __init__(self,owner,session,run,model,allowed):self.owner,self.session,self.run,self.model,self.allowed=owner,session,run,model,allowed
    def chat(self,messages,tools,*,timeout):
        with self.session.lock:
            self.owner._working(self.session,self.run)
            remaining=self.run.deadline-monotonic()
            if remaining<=0 or self.run.diagnostic_models>=8:raise ModelUnavailable
            if any(t['function']['name'] not in self.allowed for t in tools):fail('MODEL_TOOL_NOT_ALLOWED','Unexpected investigation tool.',403)
            self.run.diagnostic_models+=1
            self.run.model_calls+=1
        value=self.model.chat(messages,tools,timeout=min(8,timeout,remaining))
        with self.session.lock:
            self.owner._working(self.session,self.run)
            if monotonic()>self.run.deadline:raise ModelUnavailable
        return value


class ContextualInvestigations:
    def _frozen_session(self,session,run):
        clone=CsrSession(session.reference,session.expires_at)
        clone.selection_epoch=run.context
        for attr in ['selected_customer_id','selected_customer_summary','selected_account_id','selected_account_summary']:
            setattr(clone,attr,deepcopy(getattr(session,attr)))
        return clone

    def _billing_choices(self,session,run,title,summary):
        with session.lock:
            self._working(session,run);run.state,run.offers='NEEDS_DETAILS',{}
            self._card(run,title,summary)
            choices=[{'label':'Latest consecutive invoice comparison','request':{'objective':'FULL_COMPARISON','category':None,'mode':'DETERMINISTIC'}},
                     {'label':'Show unresolved evidence gaps','request':{'objective':'EVIDENCE_GAPS','category':None,'mode':'DETERMINISTIC'}}]
            choices += [{'label':'Investigate recorded '+c.lower().replace('_',' ')+' category','request':{'objective':'CATEGORY','category':c,'mode':'DETERMINISTIC'}} for c in CATEGORIES]
            self._offer(run,'RUN_BILLING','Choose a supported billing objective',choices)
            self._offer(run,'READ_LATEST_INVOICE_FACTS','Read latest invoice charge facts (no causal comparison)')

    def _billing_issue(self,session,run,trace,request=None):
        request=request or run.billing_request or billing_request(run.message)
        if not request:return self._billing_choices(session,run,'Clarify this billing issue','Choose the intended supported comparison/category. A generic wrong-bill complaint is not assumed to mean an increase. Separate tax, payment and refund status are not available from this evidence API.')
        run.billing_request=deepcopy(request)
        proxy=ScopedReads(self,session,run,self.billing,billing=True,reserve=request['mode']=='AGENTIC')
        with session.lock:self._working(session,run);clone=self._frozen_session(session,run)
        before=run.reads
        try:
            if request['mode']=='AGENTIC':
                engine=BillingInvestigations(proxy,ScopedModel(self,session,run,self.model,set(CRM_METHODS)),prioritize_first=True)
                legacy=Investigation(run.context,customer=CustomerSummary.model_validate({k:clone.selected_customer_summary[k] for k in ['id','customerRef','fullName','mobileMasked']}),account=AccountSummary(id=str(clone.selected_account_id),accountRef=clone.selected_account_summary['accountRef'],status='ACTIVE'),started_at=monotonic())
                clone.investigation=legacy
                result=engine._execute(clone,legacy,trace,lambda:engine._resolve(clone,legacy,trace))
                initial=proxy.first_comparison
                if initial is not None and legacy.comparison is None:fail('COMPARISON_CHANGED','The legacy investigation rejected its evidence scope. No stale comparison is published.')
                # Older in-process fixtures still need the adapter final check; real reads use the revision-bound engine.
                if initial is not None and initial.revision is None:
                    latest=proxy.first_comparison  # preserve the first source until the re-read completes
                    checked=proxy.__getattr__('comparison')(str(clone.selected_customer_id),str(clone.selected_account_id),session=clone.reference,trace=trace,step=str(uuid4()))
                    if checked!=latest:fail('COMPARISON_CHANGED','Comparison changed during AI investigation; no mixed evidence is published.')
                explained,residual=legacy.ledger.amounts() if legacy.ledger else (None,None)
                findings,evidence=legacy.ledger.render() if legacy.ledger else ([],[])
                changes=legacy.ledger.changes if legacy.ledger else {}
                analysis={'objective':'FULL_COMPARISON','category':None,'mode':'AGENTIC','status':result['status'],'reason':result['reason'],
                    'customerId':str(clone.selected_customer_id),'accountId':str(clone.selected_account_id),'comparison':initial.model_dump() if initial else None,
                    'explainedDelta':f'{explained:.2f}' if explained is not None else None,'unexplainedDelta':f'{residual:.2f}' if residual is not None else None,
                    'findings':findings,'evidence':evidence,'gaps':[{'changeRef':ref,'category':c.category,'amount':c.changeAmount,'requiredSources':SOURCE_TYPES[c.category],'outcome':'UNVERIFIED'} for ref,c in changes.items() if ref not in legacy.ledger.confirmed],
                    'focusChangeRefs':list(changes),'focusDelta':initial.delta if initial else None,'priorityChangeRefs':[],'hypothetical':None,'crmReads':run.reads-before,'modelCalls':legacy.model_requests,'executionPolicy':'LARGEST_SUPPORTED_FIRST_V1','correlationId':trace}
            else:analysis=BillingRules(proxy).analyze(clone,run.context,request['objective'],request['category'],trace)
            charges=None
            if request['objective']=='CATEGORY' and analysis['comparison'] is not None:
                comparison=proxy.first_comparison
                first=proxy.invoice_detail(str(clone.selected_customer_id),str(clone.selected_account_id),comparison.current.id,session=clone.reference,trace=trace,step=str(uuid4()))
                last=proxy.invoice_detail(str(clone.selected_customer_id),str(clone.selected_account_id),comparison.current.id,session=clone.reference,trace=trace,step=str(uuid4()))
                final=proxy.__getattr__('comparison')(str(clone.selected_customer_id),str(clone.selected_account_id),session=clone.reference,trace=trace,step=str(uuid4()))
                if first!=last or final!=comparison or first.totalAmount!=comparison.current.totalAmount:fail('COMPARISON_CHANGED','Recorded charge evidence changed. No mixed investigation is published.')
                lines=[x.model_dump() for x in first.lines if x.category==request['category']]
                charges={'invoiceRef':first.invoiceRef,'category':request['category'],'lines':lines,'recordedTotal':f'{sum((Decimal(x["amount"]) for x in lines),Decimal(0)):.2f}' if lines else None,
                    'note':'Recorded charges do not establish whether a dispute is valid or resolved. No increase does not close a disputed charge.'+(' No changed component was recorded for this category; this comparison API cannot establish the cause of an unchanged charge.' if not analysis['focusChangeRefs'] else '')}
        except UnsupportedPair:
            with session.lock:
                self._working(session,run);run.state,run.offers='NEEDS_DETAILS',{}
                self._card(run,'Requested comparison is outside this contract','Only the latest finalized consecutive invoice pair is supported. No alternate pair or different question was substituted. Explicitly choose that supported pair to continue.')
                self._offer(run,'USE_SUPPORTED_COMPARISON','Use the latest supported consecutive pair',payload=request)
            return
        analysis['crmReads']=run.reads-before
        with session.lock:
            self._working(session,run);run.state,run.offers='COMPLETED',{}
            run.mode='AI_ASSISTED' if request['mode']=='AGENTIC' and analysis['modelCalls'] else 'DETERMINISTIC'
            self._card(run,'Billing investigation · '+analysis['status'],
                'Latest consecutive finalized pair; exact signed reconciliation and unresolved evidence are shown. NO_INCREASE describes the total delta only; a charge dispute remains open. Hypotheticals are arithmetic, never adjusted invoices, refunds or credits.',kind='BILLING_ANALYSIS',data={'analysis':analysis,'currentCharges':charges,'quality':('REVISION_BOUND_AI_CANDIDATE' if proxy.first_comparison is not None and proxy.first_comparison.revision is not None else 'PROVISIONAL_LEGACY_LIMITS') if request['mode']=='AGENTIC' else 'DETERMINISTIC_VALIDATED_EVIDENCE'})
            if proxy.first_comparison is not None and proxy.first_comparison.revision is not None: run.cards[-1]['sourceRevision'] = proxy.first_comparison.revision
            self._offer(run,'RUN_BILLING','Choose another supported billing view',[{'label':'Run deterministic full comparison','request':{'objective':'FULL_COMPARISON','category':None,'mode':'DETERMINISTIC'}},{'label':'Show evidence gaps','request':{'objective':'EVIDENCE_GAPS','category':None,'mode':'DETERMINISTIC'}}])
            if analysis['comparison'] is None:self._offer(run,'READ_LATEST_INVOICE_FACTS','Read latest invoice charge facts (no causal comparison)')
            if analysis['comparison'] and Decimal(analysis['comparison']['delta'])>0 and request['objective']=='FULL_COMPARISON' and request['mode']!='AGENTIC':
                self._offer(run,'RUN_BILLING_AI','Run bounded AI comparison (review required)',payload={'objective':'FULL_COMPARISON','category':None,'mode':'AGENTIC'})

    def _order_read(self,session,run,trace,method,*args,order=None,**kwargs):
        proxy=ScopedReads(self,session,run,self.crm,order=order)
        result=getattr(proxy,method)(*args,session.reference,trace,**kwargs)
        status,value=result
        if status!=200:fail('ORDER_UNAVAILABLE','The scoped order is unavailable or changed. Refresh its list.',status if status in {404,409} else 503)
        return value

    def _orders(self,session,run,trace,cursor=None):
        if re.search(r'\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b',run.message,re.I):fail('ORDER_SELECTION_REQUIRED','Choose an offered order or its public order reference; arbitrary IDs are not accepted.',422)
        page=self._order_read(session,run,trace,'list_orders',session.selected_customer_id,session.selected_account_id,cursor=cursor)
        try:
            if not isinstance(page['items'],list) or len(page['items'])>20 or not (page['nextCursor'] is None or isinstance(page['nextCursor'],str) and len(page['nextCursor'])<=2048):raise ValueError
            for item in page['items']:
                UUID(item['id']);UUID(item['quoteId'])
                if not re.fullmatch(r'(?:ORD|ORDER)-\d{6,}',item['orderRef']) or item['status'] not in ORDER_STATES or type(item['version']) is not int or item['version']<1 or not isinstance(item['submittedAt'],str):raise ValueError
        except (ValueError,TypeError,KeyError):raise CrmInvalidResponse from None
        refs=set(re.findall(r'\b(?:ORD|ORDER)-[A-Z0-9-]+\b',run.message.upper()))
        if len(refs)>1:fail('ORDER_SELECTION_REQUIRED','Choose one order at a time.',422)
        items=[x for x in page['items'] if not refs or x['orderRef'] in refs]
        current=(session.active_order or {}).get('id')
        selected=next((x for x in items if x['id']==current),None) if not refs else None
        if selected or len(items)==1 and (refs or not page['nextCursor'] and not current):return self._order_detail(session,run,trace,selected or items[0])
        with session.lock:
            self._working(session,run);run.state,run.offers='COMPLETED',{}
            self._card(run,'Choose order' if items else 'No matching order on this page','Choose one verified account-scoped order. No first order or cross-account reference is assumed.',kind='ORDER_LIST',data={'items':items,'nextCursor':page['nextCursor']})
            if items:self._offer(run,'READ_ORDER','View order',[{'label':x['orderRef']+' · '+x['status'],'order':x} for x in items])
            if page['nextCursor']:
                if page['nextCursor'] in run.order_cursors:raise CrmInvalidResponse
                run.order_cursors.add(page['nextCursor']);self._offer(run,'MORE_ORDERS','Load older orders',payload=page['nextCursor'])

    def _order_detail(self,session,run,trace,item,mode=None):
        value=self._order_read(session,run,trace,'get_order',session.selected_customer_id,UUID(item['id']),order=item['id'])
        if value.get('id')!=item['id'] or value.get('customerId')!=str(session.selected_customer_id) or value.get('accountId')!=str(session.selected_account_id):raise CrmInvalidResponse
        if value.get('version')!=item['version'] or value.get('status')!=item['status']:fail('STALE_ORDER','Order changed since selection. Refresh its order list.')
        if value.get('orderRef')!=item['orderRef'] or not isinstance(value.get('tasks'),list) or len(value['tasks'])>32:raise CrmInvalidResponse
        try:
            ids={t['id'] for t in value['tasks']}
            if len(ids)!=len(value['tasks']):raise ValueError
            for task in value['tasks']:
                UUID(task['id'])
                if not isinstance(task['taskKey'],str) or not isinstance(task['taskType'],str) or task['state'] not in {'PENDING','RUNNING','SUCCEEDED','BLOCKED','FAILED','SKIPPED'} or not isinstance(task['prerequisites'],list) or any(p not in ids for p in task['prerequisites']):raise ValueError
        except (KeyError,ValueError,TypeError):raise CrmInvalidResponse from None
        diagnosis=None
        if mode or re.search(r'\b(why|investigat\w*|fallout|diagnos\w*|stuck|blocked|explain)\b',run.message,re.I):
            mode=mode or ('AGENTIC' if re.search(r'\b(ai|agentic)\b',run.message,re.I) else 'DETERMINISTIC')
            with session.lock:self._working(session,run);clone=self._frozen_session(session,run)
            engine=OrderInvestigations(ScopedReads(self,session,run,self.crm,order=item['id']),ScopedModel(self,session,run,self.model,{'inspect_evidence','submit_diagnosis'}))
            diagnosis=engine.start(clone,item['id'],mode,run.context,trace)
            if diagnosis['orderRevision']!=value['version']:fail('STALE_ORDER','Order changed during diagnosis. Refresh it.')
        with session.lock:
            self._working(session,run);run.state,run.offers='COMPLETED',{}
            run.mode='AI_ASSISTED' if diagnosis and diagnosis['executionMode']=='AI_ASSISTED' else 'DETERMINISTIC'
            self._card(run,'Order '+value['orderRef']+' · '+value['status'],'Recorded order status and task dependencies. Pending predecessors and running work are not proof of failure. Completed orders are complete; any fallout shown is historical. No activation ETA or business retry is inferred.',kind='ORDER_ASSISTANCE',data={'order':value,'diagnosis':diagnosis})
            self._offer(run,'DIAGNOSE_ORDER','Read-only diagnosis',[{'label':'Run rules diagnosis','mode':'DETERMINISTIC'},{'label':'Run bounded AI diagnosis','mode':'AGENTIC'}],payload=item)
