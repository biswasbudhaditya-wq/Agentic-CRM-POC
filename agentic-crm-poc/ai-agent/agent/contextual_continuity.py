"""Version-bound references and two-step read plans. No trusted business actions."""
from copy import deepcopy
from datetime import datetime,timezone
import re
from time import monotonic

from .contextual_commercial import fail

SEPARATOR=r'\s+(?:and then|and|then|also)\s+(?=(?:show|suggest\w*|recommend\w*|explain|investigat\w*|find|read|check|compar\w*|refund\w*|credit\w*|activate|retry|cancel|register|prepare|create)\b)'
READ_DOMAINS={'INVOICE','BILLING','ORDER','PRODUCT','CATALOG','CUSTOMER','SUBSCRIPTIONS'}
PLAN_ACTIVE_SECONDS=30
PLAN_TOTAL_READS=16


def linked_steps(text,classifier):
    parts=re.split(SEPARATOR,text,flags=re.I)
    if len(parts)!=2:return []
    domains=[classifier(p) for p in parts]
    if domains[0] in READ_DOMAINS and domains[1] in READ_DOMAINS|{'UNSUPPORTED'} and domains[0]!=domains[1]:
        return [{'domain':d,'message':p,'status':'NOT_STARTED','completedAt':None} for d,p in zip(domains,parts)]
    return []


class ContextualContinuity:
    def _init_plan(self,run):
        from .contextual_assistance import classify
        run.steps=linked_steps(run.original,classify)
        if not run.steps:
            parts=re.split(SEPARATOR,run.original,flags=re.I)
            domains=[classify(p) for p in parts]
            if len([d for d in domains if d])>=2 and len(set(d for d in domains if d))>1:run.domain=None
        if run.steps:
            run.step_index=0;run.active_message=run.steps[0]['message'];run.domain=run.steps[0]['domain'];run.steps[0]['status']='RUNNING'

    def _plan_view(self,run):
        if not run.steps:return None
        return {'maxSteps':2,'activeSecondsLimit':PLAN_ACTIVE_SECONDS,'readLimit':PLAN_TOTAL_READS,
                'steps':[{'step':i+1,'domain':s['domain'],'objective':s['message'],'status':s['status'],'completedAt':s['completedAt'],'actualMode':s.get('mode',run.mode if i==run.step_index else 'NOT_EXECUTED')} for i,s in enumerate(run.steps)],
                'totalReads':run.total_reads+(run.reads if run.busy else 0),'activeMs':round((run.active_seconds+(monotonic()-run.turn_started if run.busy else 0))*1000),
                'atomic':False}

    def _advance_plan(self,session,run,trace):
        if run.side_read:return self._attach_step_results(run)
        while run.steps:
            with session.lock:
                self._working(session,run)
                step=run.steps[run.step_index]
                product_done=run.domain=='PRODUCT' and any(c['kind']=='PRODUCT_RESULTS' for c in run.cards)
                if run.state!='COMPLETED' and not product_done:
                    step['status']='NEEDS_REVIEW' if run.state=='NEEDS_REVIEW' else 'NEEDS_INPUT'
                    return self._attach_step_results(run)
                failed=step['domain']=='UNSUPPORTED' or any(c.get('data',{}).get('code')=='DOMAIN_NOT_CONNECTED' for c in run.cards)
                step.update(mode=run.mode,status='UNSUPPORTED' if failed else 'COMPLETED',completedAt=datetime.now(timezone.utc).isoformat())
                current=[deepcopy(c) for c in run.cards if c['cardId'] not in {x['cardId'] for x in run.completed_cards}]
                if run.step_index==len(run.steps)-1:
                    self._attach_step_results(run)
                    if failed:run.state='PARTIAL'
                    elif not product_done:run.state='COMPLETED'
                    return
                run.completed_cards+=current
                run.step_index+=1;next_step=run.steps[run.step_index];next_step['status']='RUNNING'
                run.active_message=next_step['message'];run.domain=next_step['domain']
                run.invoice_query=None;run.billing_request=None;run.awaiting=None;run.cards=[];run.offers={}
                self._offer(run,'CANCEL_ASSISTANCE','Stop assistance')
                if run.active_seconds+monotonic()-run.turn_started>=PLAN_ACTIVE_SECONDS or run.total_reads+run.reads>=PLAN_TOTAL_READS:fail('PLAN_LIMIT','The linked request reached its total processing/read budget. Earlier results are retained.',504)
            self._resolve(session,run,trace)

    def _attach_step_results(self,run):
        ids={c['cardId'] for c in run.completed_cards}
        run.cards=deepcopy(run.completed_cards)+[c for c in run.cards if c['cardId'] not in ids]

    def _plan_failure(self,run):
        if run.steps and run.state not in {'CANCELLED','EXPIRED'}:
            if run.side_read:
                if run.completed_cards:self._attach_step_results(run);run.state='PARTIAL'
                return
            run.steps[run.step_index]['status']='FAILED'
            if run.completed_cards:
                self._attach_step_results(run);run.state='PARTIAL'

    def _history(self,run):
        if run.domain:
            run.history=(run.history+[{'domain':run.domain,'message':run.message}])[-6:]

    def _switch_task(self,session,run,trace,text):
        from .contextual_assistance import classify,named_scope
        self._history(run)
        run.active_message=text;run.domain=classify(text);run.requested=named_scope(text)
        run.criteria=None;run.awaiting=None;run.invoice_query=None;run.billing_request=None;run.billing_override=False
        run.account_cursor=None;run.invoice_seen=set();run.order_cursors=set();run.pending_task=None
        run.steps=[];run.completed_cards=[];run.step_index=0;run.active_seconds=0;run.total_reads=0
        run.advisory_binding=None;run.advisory_ack=False;run.product_message=None
        run.registration_message=None;run.draft_ack=False;run.draft_binding=None
        # Linked parsing uses the new utterance, while originalMessage remains immutable.
        run.steps=linked_steps(text,classify)
        if run.steps:
            run.active_message=run.steps[0]['message'];run.domain=run.steps[0]['domain'];run.steps[0]['status']='RUNNING'
        return self._resolve(session,run,trace)

    def _references(self,run,kind):
        return [c for c in run.cards if c['kind']==kind]

    def _continue_message(self,session,run,text,trace):
        """Return True only when handled. Scope/registration clarifications retain their handlers."""
        from .contextual_assistance import classify,named_scope,BARE,WRITE
        with session.lock:
            self._working(session,run)
            if classify(text)=='CATALOG':
                # Explicit definition reads can leave a clarification without selecting
                # a customer or replacing any session draft, advisory or trusted review.
                self._switch_task(session,run,trace,text)
                return True
            if run.awaiting=='CUSTOMER' or run.domain=='REGISTRATION' and run.draft_binding and classify(text) in {None,'REGISTRATION'}:return False
            if BARE.fullmatch(text.strip()):return False
            if re.fullmatch(r'(?:go )?back(?: to (?:the )?(?:previous|last) (?:request|result))?[.! ]*',text,re.I):
                run.state,run.offers='NEEDS_DETAILS',{}
                self._card(run,'Previous requests','Choose an earlier objective to re-read in the current verified context. Old results/actions are not replayed as current evidence.')
                choices=[{'label':h['domain']+' · '+h['message'][:120],'message':h['message']} for h in reversed(run.history) if h['domain']!='REGISTRATION']
                if choices:self._offer(run,'REVISIT_TASK','Re-read an earlier request',choices)
                return True
            if re.search(r'\b(that|this) charge\b',text,re.I):
                run.side_read=True;run.reference_cards=deepcopy(run.cards)
                invoice_cards=self._references(run,'INVOICE_DETAIL')
                if len(invoice_cards)!=1:
                    run.state,run.offers='NEEDS_DETAILS',{}
                    self._card(run,'Which recorded charge?','There is no unique invoice result in this request. Specify the invoice or read it first; no charge is inferred from unrelated history.')
                    return True
                invoice=invoice_cards[0]['data']['invoice'];answers=invoice_cards[0]['data'].get('chargeAnswers',[])
                ids={x for a in answers for x in a['lineIds']};lines=[l for l in invoice['lines'] if l['id'] in ids] if len(ids)==1 else invoice['lines']
                choices=[{'label':l['label']+' · INR '+l['amount']+' · '+l['id'][-8:],'invoice':{k:v for k,v in invoice.items() if k!='lines'},'lineId':l['id']} for l in lines]
                run.state,run.offers='NEEDS_DETAILS',{}
                self._card(run,'Choose the referenced charge','Read the exact recorded line after revalidating its invoice. These facts do not establish a causal explanation or authorize a financial adjustment.')
                if choices:self._offer(run,'READ_REFERENCED_CHARGE','Read recorded charge',choices)
                return True
            if re.search(r'\b(other|another|alternative) plan\b',text,re.I) and run.advisory_binding:
                run.side_read=True
                current=self.advisor._current(session,*run.advisory_binding,run.context)
                candidates=current.candidates[1:]
                run.state,run.offers='NEEDS_DETAILS',{}
                self._card(run,'Which eligible alternative?','Only current offered candidates are available. Their catalog revision is checked again; no different plan or quote is inferred.')
                if candidates:self._offer(run,'READ_PRODUCT_OPTION','Read an offered alternative',[{'label':c['label'],'candidateRef':c['candidateRef']} for c in candidates])
                return True
            correction=re.fullmatch(r'(?:make|change|set)\s+(?:it|that)\s*(?:to\s*)?(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)[.! ]*',text,re.I)
            explicit_budget=re.match(r'(?:(?:make|change|set|reduce)\s+)?(?:the\s+)?budget\b|(?:remove|drop)\s+(?:the\s+)?ott\b',text,re.I)
            explicit_data=re.match(r'(?:make|change|set|increase|reduce)\s+(?:the\s+)?(?:data|it|ott)\b|data\s+',text,re.I)
            if run.advisory_binding and (correction or explicit_budget or explicit_data):
                if correction:
                    current=self.advisor._current(session,*run.advisory_binding,run.context)
                    if any(l.get('budget') for l in current.needs.get('lines',[])):
                        run.state,run.offers='NEEDS_DETAILS',{};self._card(run,'Which budget should change?','Line budgets and a total budget exist. Use the complete needs review to identify the exact target; no amount was replaced.')
                        return True
                    text='Make budget '+correction[1]
                run.domain='PRODUCT'
                self._correct_product(session,run,trace,text)
                return True
            proposed=classify(text)
            requested=named_scope(text)
            # A pronoun may use only the unchanged verified workspace, never a name guessed from history.
            if re.search(r'\b(his|her|their|that customer|same customer)\b',text,re.I) and not session.selected_customer_id:
                run.active_message=text;run.domain=proposed;run.awaiting='CUSTOMER';run.state,run.offers='NEEDS_SCOPE',{}
                self._card(run,'Which customer does this refer to?','Name or select the customer. No identity is inferred from an unrelated or expired request.')
                return True
            if proposed in READ_DOMAINS and re.search(r'\b(his|her|their|same customer)\b',text,re.I) and session.selected_customer_id and not requested.get('customerRef') and not requested.get('name'):
                self._switch_task(session,run,trace,text);return True
            if proposed and not WRITE.search(text):
                run.pending_task={'message':text,'domain':proposed,'context':run.context}
                run.state,run.offers='NEEDS_DETAILS',{}
                self._card(run,'Continue or change this request?','Your previous objective and any draft/quote recovery are retained. Choose explicitly before reading a new topic or scope.')
                self._offer(run,'RESOLVE_TOPIC','Choose how to continue',[{'label':'Start the new objective','new':True},{'label':'Keep the current objective','new':False}])
                return True
            return False

    def _continuity_action(self,session,run,trace,kind,chosen,offered):
        if kind=='RESOLVE_TOPIC':
            task=run.pending_task
            if not task or task['context']!=run.context:fail('STALE_TASK','The pending topic changed. Start again.')
            if chosen['new']:self._switch_task(session,run,trace,task['message'])
            else:
                run.pending_task=None
                self._resolve(session,run,trace)
            return True
        if kind=='REVISIT_TASK':
            self._switch_task(session,run,trace,chosen['message']);return True
        if kind=='READ_REFERENCED_CHARGE':
            run.side_read=True
            self._invoice_detail(session,run,trace,chosen['invoice'])
            with session.lock:
                self._working(session,run)
                card=run.cards[0];line=next((l for l in card['data']['invoice']['lines'] if l['id']==chosen['lineId']),None)
                if not line:fail('STALE_CHARGE','The referenced charge is no longer in this invoice.')
                card['data']['chargeAnswers']=[{'label':line['label'],'amount':line['amount'],'currency':'INR','lineIds':[line['id']],'note':'Exact recorded line after invoice revalidation; causal rating/payment facts are not inferred.'}]
                run.completed_cards=[deepcopy(card) if c['kind']=='INVOICE_DETAIL' and c['data']['invoice']['id']==card['data']['invoice']['id'] else c for c in run.completed_cards]
                if run.advisory_binding and any(c['kind'] in {'PRODUCT_NEEDS','PRODUCT_RESULTS'} for c in run.reference_cards):
                    current=self.advisor._current(session,*run.advisory_binding,run.context)
                    self._product_card(session,run,self.advisor._response(current,trace))
                    run.cards=[card]+run.cards if not any(c['cardId']==card['cardId'] for c in run.completed_cards) else run.cards
            return True
        if kind=='READ_PRODUCT_OPTION':
            run.side_read=True
            with session.lock:
                self._working(session,run);current=self.advisor._current(session,*run.advisory_binding,run.context)
                wanted=next((c for c in current.candidates if c['candidateRef']==chosen['candidateRef']),None)
                if wanted is None:fail('STALE_ADVISORY','That candidate is no longer offered.')
                timeout=self._domain_budget(session,run);run.reads+=1
                revision=current.catalog_revision
            status,page=self.crm.catalog_offerings({'limit':'1'},session.reference,trace,timeout=timeout)
            with session.lock:
                self._working(session,run)
                if status!=200 or page.get('catalogRevision')!=revision:fail('CATALOG_CHANGED','Catalog changed. Review needs and match again; the old alternative is not current.')
                current=self.advisor._current(session,*run.advisory_binding,run.context)
                self._product_card(session,run,self.advisor._response(current,trace));run.cards[0]['data']['highlightCandidateRef']=chosen['candidateRef']
            return True
        return False

class CommercialReads:
    def __init__(self,owner,session,run):self.owner,self.session,self.run=owner,session,run
    def __getattr__(self,method):
        if method not in {'catalog_offerings','match_products'}:fail('READ_NOT_ALLOWED','Only catalog revision and qualified matching are available.',403)
        def read(*args,**kwargs):
            with self.session.lock:
                timeout=self.owner._domain_budget(self.session,self.run)
                if method=='match_products' and (str(args[0])!=str(self.session.selected_customer_id) or str(args[1])!=str(self.session.selected_account_id)):fail('READ_NOT_ALLOWED','Match only within the verified scope.',403)
                self.run.reads+=1
            kwargs['timeout']=min(timeout,kwargs.get('timeout',3))
            result=getattr(self.owner.crm,method)(*args,**kwargs)
            with self.session.lock:
                self.owner._working(self.session,self.run)
                if monotonic()>self.run.deadline:fail('READ_LIMIT','Matching reached its turn deadline.',504)
            return result
        return read
