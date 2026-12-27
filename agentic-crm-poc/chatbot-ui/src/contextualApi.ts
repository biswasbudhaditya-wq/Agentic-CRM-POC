import { AgentRequestError } from './agentApi';
import { isRecord, isUuid, isDraft, isCustomerDetail, isAccountPage, type Draft, type CustomerDetail, type AccountSummary } from './crmRecords';
import { isSubscription, type Subscription } from './subscriptionApi';
import { isAdvisorResult, type AdvisorResult } from './advisorApi';
import { isOffering, type CatalogPage } from './catalogApi';
import { isFinalizedInvoice, type InvoiceDetail, type InvoicePage } from './billingInvoiceApi';
import { checked as checkedBilling, type BillingAnalysis, type BillingObjective, type BillingCategory } from './billingAnalysisApi';
import { checked as checkedDiagnosis, type OrderDiagnosis } from './orderInvestigationApi';
import type { OrderDetail, OrderSummary } from './orderApi';

export type ContextualScope = { contextVersion: number; customerRef: string | null; accountRef: string | null };
export type ContextualAction = { actionId: string; kind: string; label: string; expiresAt: string;
  choices: { choiceId: string; label: string }[] };
type CardBase = { cardId: string; title: string; summary: string; status: string; scope: ContextualScope };
export type ContextualCard = CardBase & (
  { kind:'LIMITATION'; data:{code:string;nextStep:string} } |
  { kind:'CUSTOMER_CHOICES'|'ACCOUNT_CHOICES';data:{items:{reference:string;label:string}[];hasMore:boolean} } |
  { kind:'CUSTOMER_DETAIL';data:{customer:CustomerDetail} } |
  { kind:'ACCOUNT_LIST';data:{items:AccountSummary[];nextCursor:string|null} } |
  { kind:'SUBSCRIPTION_LIST';data:{items:Subscription[];nextCursor:string|null} } |
  { kind:'SUBSCRIPTION_DETAIL';data:{subscription:Subscription} } |
  { kind:'REGISTRATION_REFERENCE';data:{draft:Draft} } |
  { kind:'INVOICE_DETAIL';data:{invoice:InvoiceDetail;chargeAnswers:{label:string;amount:string|null;currency:'INR';lineIds:string[];note:string}[]} } |
  { kind:'INVOICE_LIST';data:InvoicePage } |
  { kind:'CATALOG_FACTS';data:CatalogPage } |
  { kind:'PRODUCT_NEEDS'|'PRODUCT_RESULTS';data:{advisory:AdvisorResult;catalogRevision:string|null;highlightCandidateRef?:string} } |
  { kind:'BILLING_ANALYSIS';data:{analysis:BillingAnalysis;quality:'PROVISIONAL_LEGACY_LIMITS'|'REVISION_BOUND_AI_CANDIDATE'|'DETERMINISTIC_VALIDATED_EVIDENCE';currentCharges:null|{invoiceRef:string;category:BillingCategory;lines:InvoiceDetail['lines'];recordedTotal:string|null;note:string}} } |
  { kind:'ORDER_LIST';data:{items:OrderSummary[];nextCursor:string|null} } |
  { kind:'ORDER_ASSISTANCE';data:{order:OrderDetail;diagnosis:OrderDiagnosis|null} });
export type ContextualRun = { runId: string; version: number; originalMessage: string; activeMessage:string; scope: ContextualScope;
  state: 'RUNNING' | 'NEEDS_SCOPE' | 'NEEDS_DETAILS' | 'NEEDS_REVIEW' | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  actualMode: 'DETERMINISTIC'|'AI_ASSISTED'|'MIXED'; plan:null|{maxSteps:2;activeSecondsLimit:number;readLimit:number;totalReads:number;activeMs:number;atomic:false;steps:{step:number;domain:string;objective:string;status:string;completedAt:string|null;actualMode:string}[]}; cards: ContextualCard[]; actions: ContextualAction[]; correlationId: string; expiresAt: string };

function scope(value: unknown): value is ContextualScope {
  return isRecord(value) && Number.isSafeInteger(value.contextVersion) && Number(value.contextVersion) >= 0 &&
    (value.customerRef === null || typeof value.customerRef === 'string' && /^CRM-\d{6}$/.test(value.customerRef)) &&
    (value.accountRef === null || typeof value.accountRef === 'string' && /^BA-\d{6}$/.test(value.accountRef));
}
function short(value: unknown): value is string { return typeof value === 'string' && value.length <= 4000; }
function invoiceRecord(value:unknown):boolean{return isRecord(value)&&isUuid(value.customerId)&&isUuid(value.accountId)&&isFinalizedInvoice(value,value.customerId,value.accountId);}
function orderSummary(v:unknown):boolean{return isRecord(v)&&isUuid(v.id)&&isUuid(v.quoteId)&&typeof v.orderRef==='string'&&/^(ORD|ORDER)-\d{6,}$/.test(v.orderRef)&&['ACKNOWLEDGED','IN_PROGRESS','HELD','FAILED','COMPLETED'].includes(String(v.status))&&Number.isSafeInteger(v.version)&&Number(v.version)>0&&short(v.submittedAt);}
function cardData(card: Record<string,unknown>): boolean {
  const data=card.data;if(!isRecord(data))return false;
  switch(card.kind){
    case 'LIMITATION':return short(data.code)&&short(data.nextStep);
    case 'CUSTOMER_CHOICES':case 'ACCOUNT_CHOICES':return Array.isArray(data.items)&&data.items.length<=20&&data.items.every(i=>isRecord(i)&&short(i.reference)&&short(i.label))&&typeof data.hasMore==='boolean';
    case 'CUSTOMER_DETAIL':return isCustomerDetail(data.customer);
    case 'ACCOUNT_LIST':return isAccountPage(data)&&data.items.length<=20;
    case 'SUBSCRIPTION_LIST':return Array.isArray(data.items)&&data.items.length<=20&&data.items.every(isSubscription)&&(data.nextCursor===null||short(data.nextCursor));
    case 'SUBSCRIPTION_DETAIL':return isSubscription(data.subscription);
    case 'REGISTRATION_REFERENCE':return isDraft(data.draft);
    case 'BILLING_ANALYSIS':{
      const a=data.analysis;if(!isRecord(a)||!isUuid(a.customerId)||!isUuid(a.accountId)||!['DETERMINISTIC','AGENTIC'].includes(String(a.mode))||!['PROVISIONAL_LEGACY_LIMITS','REVISION_BOUND_AI_CANDIDATE','DETERMINISTIC_VALIDATED_EVIDENCE'].includes(String(data.quality)))return false;
      try{checkedBilling(a,a.customerId,a.accountId,a.objective as BillingObjective,a.category as BillingCategory|null,a.mode as 'DETERMINISTIC'|'AGENTIC');}catch{return false;}
      const c=data.currentCharges;return c===null||isRecord(c)&&short(c.invoiceRef)&&short(c.category)&&short(c.note)&&(c.recordedTotal===null||typeof c.recordedTotal==='string'&&/^-?\d+\.\d{2}$/.test(c.recordedTotal))&&Array.isArray(c.lines)&&c.lines.every(l=>isRecord(l)&&isUuid(l.id)&&short(l.label)&&l.category===c.category&&typeof l.amount==='string'&&/^-?\d+\.\d{2}$/.test(l.amount));
    }
    case 'ORDER_LIST':return Array.isArray(data.items)&&data.items.length<=20&&data.items.every(orderSummary)&&(data.nextCursor===null||short(data.nextCursor));
    case 'ORDER_ASSISTANCE':{
      const o=data.order;if(!isRecord(o)||!orderSummary(o)||!isUuid(o.customerId)||!isUuid(o.accountId)||!Array.isArray(o.tasks)||o.tasks.length>32||!o.tasks.every(t=>isRecord(t)&&isUuid(t.id)&&short(t.taskKey)&&short(t.taskType)&&['PENDING','RUNNING','SUCCEEDED','BLOCKED','FAILED','SKIPPED'].includes(String(t.state))&&Array.isArray(t.prerequisites)&&t.prerequisites.every(isUuid)))return false;
      if(data.diagnosis===null)return true;
      try{const d=checkedDiagnosis(data.diagnosis);return d.orderId===o.id&&d.orderRevision===o.version;}catch{return false;}
    }
    case 'PRODUCT_NEEDS':case 'PRODUCT_RESULTS':return isAdvisorResult(data.advisory)&&(data.catalogRevision===null||short(data.catalogRevision))&&(data.highlightCandidateRef===undefined||typeof data.highlightCandidateRef==='string'&&data.advisory.candidates.some(c=>c.candidateRef===data.highlightCandidateRef));
    case 'CATALOG_FACTS':return short(data.catalogRevision)&&Array.isArray(data.items)&&data.items.length<=20&&data.items.every(isOffering)&&(data.nextCursor===null||short(data.nextCursor));
    case 'INVOICE_LIST':return Array.isArray(data.items)&&data.items.length<=20&&data.items.every(invoiceRecord)&&(data.nextCursor===null||short(data.nextCursor));
    case 'INVOICE_DETAIL':{
      const i=data.invoice;if(!isRecord(i)||!invoiceRecord(i)||!Array.isArray(i.lines)||i.lines.length>1000)return false;
      if(!Array.isArray(data.chargeAnswers)||data.chargeAnswers.length>5||!data.chargeAnswers.every(a=>isRecord(a)&&short(a.label)&&short(a.note)&&a.currency==='INR'&&(a.amount===null||typeof a.amount==='string'&&/^-?\d+\.\d{2}$/.test(a.amount))&&Array.isArray(a.lineIds)&&a.lineIds.every(isUuid)))return false;
      const lines=i.lines;if(!lines.every(l=>isRecord(l)&&isUuid(l.id)&&isUuid(l.componentId)&&['ROAMING_USAGE','DISCOUNT','RECURRING','OTHER'].includes(String(l.category))&&short(l.label)&&typeof l.amount==='string'&&/^-?\d+\.\d{2}$/.test(l.amount)))return false;
      return new Set(lines.map(l=>l.id)).size===lines.length&&lines.reduce((sum,l)=>sum+BigInt(String(l.amount).replace('.','')),0n)===BigInt(String(i.totalAmount).replace('.',''));
    }
    default:return false;
  }
}
export function isContextualRun(value: unknown): value is ContextualRun {
  if (!isRecord(value) || !isUuid(value.runId) || !Number.isSafeInteger(value.version) || Number(value.version) < 1 ||
      !short(value.originalMessage) || !short(value.activeMessage) || !scope(value.scope) || !['DETERMINISTIC','AI_ASSISTED','MIXED'].includes(String(value.actualMode)) ||
      !['RUNNING','NEEDS_SCOPE','NEEDS_DETAILS','NEEDS_REVIEW','COMPLETED','PARTIAL','FAILED','CANCELLED','EXPIRED'].includes(String(value.state)) ||
      !isUuid(value.correlationId) || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt)) ||
      !Array.isArray(value.cards) || value.cards.length > 20 || !Array.isArray(value.actions) || value.actions.length > 10) return false;
  const p=value.plan;if(p!==null&&(!isRecord(p)||p.maxSteps!==2||p.atomic!==false||!Array.isArray(p.steps)||p.steps.length>2||!p.steps.every(s=>isRecord(s)&&Number.isSafeInteger(s.step)&&short(s.domain)&&short(s.objective)&&short(s.status))))return false;
  const verifiedScope = value.scope;
  return value.cards.every(c => isRecord(c) && isUuid(c.cardId) &&
    short(c.title) && short(c.summary) && scope(c.scope) && c.scope.contextVersion === verifiedScope.contextVersion && cardData(c)) &&
    value.actions.every(a => isRecord(a) && isUuid(a.actionId) && short(a.label) &&
      ['CHOOSE_CAPABILITY','RESOLVE_CONFLICT','SELECT_CUSTOMER','SELECT_ACCOUNT','MORE_ACCOUNTS','RETRY_READ','RETRY_REGISTRATION_PREPARATION','RETRY_PRODUCT_PREPARATION','CANCEL_ASSISTANCE','RESOLVE_DRAFT','OPEN_REGISTRATION','MORE_CUSTOMER_ACCOUNTS','MORE_SUBSCRIPTIONS','READ_SUBSCRIPTION','MORE_INVOICES','READ_INVOICE','MORE_CATALOG','RESOLVE_ADVISORY','CONFIRM_NEEDS','RUN_BILLING','RUN_BILLING_AI','USE_SUPPORTED_COMPARISON','READ_LATEST_INVOICE_FACTS','READ_ORDER','MORE_ORDERS','DIAGNOSE_ORDER','RESOLVE_TOPIC','REVISIT_TASK','READ_REFERENCED_CHARGE','READ_PRODUCT_OPTION'].includes(String(a.kind)) &&
      typeof a.expiresAt === 'string' && Number.isFinite(Date.parse(a.expiresAt)) && Array.isArray(a.choices) && a.choices.length <= 20 &&
      a.choices.every(c => isRecord(c) && isUuid(c.choiceId) && short(c.label)));
}
async function request(path: string, body?: object, signal?: AbortSignal): Promise<ContextualRun> {
  let response: Response; let value: unknown;
  try {
    response = await fetch('/api/contextual-assistance/runs' + path, { method: body ? 'POST' : 'GET',
      credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000) });
    value = await response.json();
  } catch { throw new AgentRequestError('Assistance did not respond. Its original operation may still finish; recover the original request before trying again.', 0); }
  if (!response.ok) {
    const error = isRecord(value) ? value : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'Assistance is unavailable.',
      response.status, typeof error.code === 'string' ? error.code : undefined, response.headers.get('X-Correlation-Id') ?? undefined);
  }
  if (!isContextualRun(value)) throw new AgentRequestError('Assistance returned an invalid result.',502);
  return value;
}
export const startContextual = (body: object, signal?: AbortSignal) => request('',body,signal);
export const readContextual = (id: string, signal?: AbortSignal) => request('/'+encodeURIComponent(id),undefined,signal);
export const turnContextual = (id: string, body: object, signal?: AbortSignal) => request('/'+encodeURIComponent(id)+'/turns',body,signal);
export const actionContextual = (id: string, body: object, signal?: AbortSignal) => request('/'+encodeURIComponent(id)+'/actions',body,signal);
export async function contextualAvailability(signal?:AbortSignal):Promise<boolean>{
  const r=await fetch('/api/contextual-assistance/status',{credentials:'same-origin',cache:'no-store',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8000)]):AbortSignal.timeout(8000)});
  const v:unknown=await r.json();if(!r.ok||!isRecord(v)||typeof v.enabled!=='boolean')throw new AgentRequestError('Could not verify contextual availability.',r.status);return v.enabled;
}
