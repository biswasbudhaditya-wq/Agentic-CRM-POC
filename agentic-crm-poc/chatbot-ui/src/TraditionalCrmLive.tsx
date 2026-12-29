import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AgentRequestError, confirmDraft, getDraft, getTransaction, openSession, reviewDuplicates, sendChat } from './agentApi';
import { clearPendingConfirmation, readPendingConfirmation, savePendingConfirmation, type PendingConfirmation } from './confirmation';
import { clearPendingAccount, readPendingAccount, savePendingAccount, type PendingAccountCreate } from './accountPending';
import type { AccountSummary, CreationResult, CustomerDetail, CustomerSearch, Draft } from './crmRecords';
import { createManualAccount, createManualDraft, editManualDraft, discardRegistration, listCustomerAccounts, searchCustomers, selectManualCustomer,
  isMobileSearchValue, mobileSearchMessage, type ManualAttributes, type SearchCriteria } from './traditionalApi';
import { Glyph } from './TraditionalCrmPreview';
import { getWorkspace, selectWorkspace, type WorkspaceContext } from './workspaceApi';
import { CatalogBrowser } from './CatalogBrowser';
import { CommercialWorkspace } from './CommercialWorkspace';
import { AdvisorWizard } from './AdvisorWizard';
import { SubscriptionBrowser } from './SubscriptionBrowser';
import type { Quote } from './commercialApi';
import { OrderWorkspace } from './OrderWorkspace';
import { readPendingOrder, pendingOrderEvent, type OrderDetail } from './orderApi';
import { NewSubscriptionJourney, type SubscriptionCandidate } from './NewSubscriptionJourney';
import { ResourceBrowser } from './ResourceBrowser';
import { BillingInvoiceWorkspace } from './BillingInvoiceWorkspace';
import { BillingAnalysisPanel } from './BillingAnalysisPanel';
import { AnalyticsDashboard } from './AnalyticsDashboard';
import { ContextualAssistant } from './ContextualAssistant';
import { AssistanceDrawer } from './AssistanceDrawer';
import { CustomerTabs, CustomerWorkspaceHeader } from './CustomerWorkspace';
import { customerTab, workspacePath, type Screen } from './customerRoutes';
import { useWorkspaceNavigation } from './useWorkspaceNavigation';
import { readCustomerWorkspace, StaleCustomerCardError, type CustomerCardTarget } from './customerWorkspaceRead';
import './customerWorkspace.css';

type Session = 'opening' | 'active' | 'unavailable' | 'expired';
type SearchField = 'name' | 'mobile' | 'customerRef';
type FormValues = {
  fullName: string; mobile: string; identityRef: string; email: string;
  line1: string; line2: string; city: string; region: string; postalCode: string; countryCode: string;
};

const blankForm: FormValues = {
  fullName: '', mobile: '', identityRef: '', email: '', line1: '', line2: '', city: '', region: '', postalCode: '', countryCode: 'IN',
};
const rejectionCodes = new Set([
  'STALE_DRAFT', 'DRAFT_NOT_READY', 'DRAFT_EXPIRED', 'DRAFT_CANCELLED', 'DRAFT_ALREADY_COMMITTED',
  'DUPLICATE_IDENTITY', 'DUPLICATE_REVIEW_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'TRANSACTION_ID_CONFLICT',
]);

function attributes(values: FormValues): ManualAttributes {
  return {
    fullName: values.fullName, mobile: values.mobile, identityRef: values.identityRef,
    email: values.email || null,
    address: {
      line1: values.line1, line2: values.line2 || null, city: values.city,
      region: values.region || null, postalCode: values.postalCode || null, countryCode: values.countryCode,
    },
  };
}

function fromDraft(draft: Draft): FormValues {
  const value = draft.attributes;
  return {
    fullName: value.fullName ?? '', mobile: value.mobile ?? '', identityRef: value.identityRef ?? '', email: value.email ?? '',
    line1: value.address?.line1 ?? '', line2: value.address?.line2 ?? '', city: value.address?.city ?? '',
    region: value.address?.region ?? '', postalCode: value.address?.postalCode ?? '', countryCode: value.address?.countryCode ?? 'IN',
  };
}

function initials(name: string): string {
  return name.split(/\s+/).slice(0, 2).map((word) => word[0] ?? '').join('').toUpperCase();
}

export function TraditionalCrmLive() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [assistanceOpen, setAssistanceOpen] = useState(() => window.matchMedia('(min-width: 1000px)').matches);
  const [session, setSession] = useState<Session>('opening');
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<AgentRequestError | null>(null);
  const [searchField, setSearchField] = useState<SearchField>('name');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState<CustomerSearch | null>(null);
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [accountCursor, setAccountCursor] = useState<string | null>(null);
  const [form, setForm] = useState<FormValues>(blankForm);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [registrationInAssistant, setRegistrationInAssistant] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<Draft | null>(null);
  const [discardError, setDiscardError] = useState('');
  const [discardUncertain, setDiscardUncertain] = useState(false);
  const [registrationNotice, setRegistrationNotice] = useState('');
  const [registrationDiscarded, setRegistrationDiscarded] = useState(0);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const [reviewedCandidates, setReviewedCandidates] = useState<Record<string, CustomerDetail>>({});
  const [pending, setPending] = useState<PendingConfirmation | null>(readPendingConfirmation);
  const [canRetry, setCanRetry] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [creation, setCreation] = useState<CreationResult | null>(null);
  const [accountType, setAccountType] = useState<'POSTPAID' | 'PREPAID'>('POSTPAID');
  const [accountReviewed, setAccountReviewed] = useState(false);
  const [pendingAccount, setPendingAccount] = useState<PendingAccountCreate | null>(readPendingAccount);
  const [accountCreation, setAccountCreation] = useState<{ account: AccountSummary; transactionId: string } | null>(null);
  const [accountRecoveryNotice, setAccountRecoveryNotice] = useState('');
  const [workspace, setWorkspace] = useState<WorkspaceContext | null>(null);
  const [contextualScopeBusy, setContextualScopeBusy] = useState(false);
  const workspaceRef = useRef<WorkspaceContext | null>(null);
  const [assistantInput, setAssistantInput] = useState('');
  const [assistantReply, setAssistantReply] = useState('');
  const [assistantSearch, setAssistantSearch] = useState<CustomerSearch | null>(null);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantError, setAssistantError] = useState('');
  const inFlight = useRef(false);
  const epoch = useRef(0);
  const scopeRead = useRef<AbortController | null>(null);
  const opening = useRef<{ attempt: number; request: Promise<void> } | null>(null);
  const [accountDirty, setAccountDirty] = useState(false);
  const [toolDirty, setToolDirty] = useState(false);
  const [commercialBusy, setCommercialBusy] = useState(false);
  const [pendingOrder, setPendingOrder] = useState(readPendingOrder);
  const [subscriptionCandidate, setSubscriptionCandidate] = useState<SubscriptionCandidate | null>(null);
  const [knownOrder, setKnownOrder] = useState<OrderDetail | null>(null);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const returnSubscriptionFocus = useRef(false);
  useEffect(() => {
    const update = () => setPendingOrder(readPendingOrder());
    window.addEventListener(pendingOrderEvent, update);
    return () => window.removeEventListener(pendingOrderEvent, update);
  }, []);
  const [navigationRequest, setNavigationRequest] = useState<{ action: () => void } | null>(null);
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const registrationDirty = !creation && JSON.stringify(form) !== JSON.stringify(draft ? fromDraft(draft) : blankForm);
  const hasUnsaved = registrationDirty || accountDirty || accountReviewed || toolDirty;
  const { route, url, navigate } = useWorkspaceNavigation(requestNavigation, hasUnsaved || !!busy || commercialBusy);
  const { screen, catalogRef, quoteId, orderId, invoiceId, subscriptionId } = route;
  const activeTab = customerTab(screen);

  function discardLocalChanges() {
    setForm(draft ? fromDraft(draft) : blankForm); setAccountReviewed(false); setAccountDirty(false);
    setAccountType('POSTPAID'); setToolDirty(false);
  }
  function requestNavigation(action: () => void) {
    if (inFlight.current || contextualScopeBusy || commercialBusy) { setError(new AgentRequestError('Wait for the current CRM operation to finish.', 0)); return; }
    if (hasUnsaved) setNavigationRequest({ action }); else action();
  }
  useEffect(() => {
    if (navigationRequest && !leaveDialog.current?.open) leaveDialog.current?.showModal();
    if (!navigationRequest && leaveDialog.current?.open) leaveDialog.current?.close();
  }, [navigationRequest]);
  useEffect(() => {
    if (!hasUnsaved) return;
    const leaving = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', leaving);
    return () => window.removeEventListener('beforeunload', leaving);
  }, [hasUnsaved]);


  function syncWorkspace(next: WorkspaceContext) {
    const previous = workspaceRef.current;
    workspaceRef.current = next;
    setWorkspace(next);
    if (previous?.contextVersion !== next.contextVersion) setSubscriptionCandidate(null);
    if (previous?.customer?.id !== next.customer?.id || previous?.account?.id !== next.account?.id) setKnownOrder(null);
    if (previous?.customer?.id !== next.customer?.id) {
      setCustomer((current) => current?.id === next.customer?.id ? current : null);
      setAccounts([]); setAccountCursor(null); setAccountReviewed(false); setAccountCreation(null);
      setAssistantReply(''); setAssistantSearch(null);
    } else if (previous?.account?.id !== next.account?.id) {
      setAssistantReply(''); setAssistantSearch(null);
    }
  }

  function acceptContextualWorkspace(next: WorkspaceContext) {
    const changed = workspaceRef.current?.contextVersion !== next.contextVersion;
    if (changed) epoch.current += 1;
    syncWorkspace(next);
    if (changed && next.customer) {
      const version = next.contextVersion;
      void Promise.all([selectManualCustomer(next.customer.id),listCustomerAccounts(next.customer.id)]).then(([detail,page]) => {
        if (workspaceRef.current?.contextVersion !== version) return;
        setCustomer(detail);setAccounts(page.items);setAccountCursor(page.nextCursor);
      }).catch((failure: unknown) => {
        if (workspaceRef.current?.contextVersion === version) setError(failure instanceof AgentRequestError ? failure : new AgentRequestError('Could not refresh customer details.',0));
      });
    }
  }

  function openContextualCustomer(target: CustomerCardTarget) {
    const original = workspaceRef.current;
    requestNavigation(() => {
      if (!original || pending || pendingAccount || readPendingOrder()) {
        setError(new AgentRequestError('Verify any pending confirmation before opening Customer 360.', 409));
        return;
      }
      const signal = beginScopeRead();
      void perform('Opening Customer 360', async (stillCurrent) => {
        try {
          const result = await readCustomerWorkspace(target, original, {
            workspace: getWorkspace, customer: selectManualCustomer,
            accounts: (id, requestSignal) => listCustomerAccounts(id, undefined, requestSignal),
          }, signal);
          if (!stillCurrent()) return;
          if (workspaceRef.current?.contextVersion !== target.contextVersion) throw new StaleCustomerCardError();
          syncWorkspace(result.scope);
          setCustomer(result.customer); setAccounts(result.accounts.items); setAccountCursor(result.accounts.nextCursor);
          go('customer', target.customerRef, true);
        } catch (failure) {
          if (failure instanceof StaleCustomerCardError) throw new AgentRequestError(failure.message, 409, 'STALE_CONTEXT');
          throw failure;
        }
      });
    });
  }

  function beginScopeRead() {
    scopeRead.current?.abort();
    const controller = new AbortController();
    scopeRead.current = controller;
    epoch.current += 1;
    return controller.signal;
  }

  useEffect(() => {
    let active = true;
    if (opening.current?.attempt !== sessionAttempt) {
      opening.current = { attempt: sessionAttempt, request: openSession() };
    }
    void opening.current.request.then(() => getWorkspace()).then(async (context) => {
      if (!active) return;
      syncWorkspace(context);
      if (context.customer) {
        const detail = await selectManualCustomer(context.customer.id);
        const page = await listCustomerAccounts(context.customer.id);
        if (!active) return;
        setCustomer(detail); setAccounts(page.items); setAccountCursor(page.nextCursor);
        syncWorkspace(await getWorkspace());
      }
      if (active) setSession('active');
    }).catch((failure: AgentRequestError) => {
      if (active) { setSession('unavailable'); setError(failure); }
    });
    return () => { active = false; };
  }, [sessionAttempt]);

  useEffect(() => {
    beginScopeRead(); setError(null); setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [url]);

  function go(next: Screen, ref?: string, verified = false) {
    const current = workspaceRef.current;
    navigate(workspacePath(next, ref, current?.customer?.customerRef, current?.account?.accountRef), { verified });
  }

  useEffect(() => {
    if (screen === 'subscriptions' && returnSubscriptionFocus.current) {
      returnSubscriptionFocus.current = false;
      document.querySelector<HTMLButtonElement>('.p3-subscriptions .p3-primary')?.focus();
    }
  }, [screen]);

  async function quoteSaved(saved: Quote) {
    setToolDirty(false);
    try {
      const next = await getWorkspace();
      if (next.customer?.id !== saved.customerId || next.account?.id !== saved.accountId || next.quote?.id !== saved.id)
        throw new AgentRequestError('The workspace changed. Reload and review the saved quotation in its original scope.', 409);
      syncWorkspace(next); go('quote', saved.id, true);
    } catch (failure) { setError(failure instanceof AgentRequestError ? failure : new AgentRequestError('Quote saved; reload the workspace to verify its current review.', 0)); }
  }
  async function orderVerified(id: string) {
    const original = workspaceRef.current;
    try {
      const next = await getWorkspace();
      if (!original?.customer || !original.account || next.customer?.id !== original.customer.id || next.account?.id !== original.account.id)
        throw new AgentRequestError('Order outcome verified. Restore its original scope to read progress.', 409);
      syncWorkspace(next); setToolDirty(false); go('orders', id, true);
    } catch (failure) { setError(failure instanceof AgentRequestError ? failure : new AgentRequestError('Order acknowledged. Open Orders to read progress.', 0)); }
  }
  function openSubscriptions() { setInventoryRevision(value => value + 1); go('subscriptions'); }
  function startSubscription(candidate: SubscriptionCandidate | null = null) {
    requestNavigation(() => {
      if (readPendingOrder() || pending || pendingAccount) { setError(new AgentRequestError('Verify the pending confirmation before preparing another subscription.', 409)); return; }
      setSubscriptionCandidate(candidate); go('new-subscription', undefined, true);
    });
  }

  function restartSession() {
    beginScopeRead(); workspaceRef.current = null; setWorkspace(null);
    setSession('opening'); setError(null); setSessionAttempt((attempt) => attempt + 1);
    setSearch(null); setCustomer(null); setAccounts([]); setAccountCursor(null); setDraft(null); setReviewedCandidates({});
    setAccountDirty(false); setToolDirty(false); setForm(blankForm);
    setCanRetry(false);
    if (pending) setRecoveryNotice('The original CSR session may be required to recover this transaction. Keep its saved reference.');
    if (pendingAccount) setAccountRecoveryNotice('The original demo session may be required. Keep the saved transaction reference.');
  }

  function expireSession(failure: AgentRequestError) {
    beginScopeRead();
    workspaceRef.current = null; setWorkspace(null);
    setCustomer(null); setAccounts([]); setAccountCursor(null); setSearch(null);
    setDraft(null); setForm(blankForm);
    setAssistantReply(''); setAssistantSearch(null); setAssistantError('');
    setReviewedCandidates({}); setAccountReviewed(false); setCanRetry(false);
    if (pending) setRecoveryNotice('The original CSR session may be required. Keep the saved transaction reference; do not start another confirmation.');
    if (pendingAccount) setAccountRecoveryNotice('The original CSR session may be required. Keep the saved account transaction reference.');
    setAccountDirty(false); setToolDirty(false); setNavigationRequest(null);
    setSession('expired'); setError(failure);
  }

  async function perform(label: string, action: (stillCurrent: () => boolean) => Promise<void>) {
    if (session !== 'active' || inFlight.current || contextualScopeBusy) return;
    inFlight.current = true;
    const started = epoch.current;
    setBusy(label); setError(null);
    try {
      await action(() => epoch.current === started);
    } catch (failure) {
      if (epoch.current !== started) return;
      if (failure instanceof AgentRequestError) {
        if (failure.status === 401 && failure.code === 'SESSION_REQUIRED') { expireSession(failure); return; }
        if (failure.code === 'STALE_CONTEXT') {
          try { syncWorkspace(await getWorkspace()); } catch { /* Keep the visible stale-context error. */ }
        }
        setError(failure);
      } else {
        setError(new AgentRequestError('The CRM request failed. Try again when the service is available.', 0));
      }
    } finally {
      inFlight.current = false;
      setBusy('');
    }
  }

  function findCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = searchField === 'mobile' ? searchText : searchText.trim();
    if (!value || pending) return;
    if (searchField === 'mobile' && !isMobileSearchValue(value)) {
      setError(new AgentRequestError(mobileSearchMessage,422,'INVALID_MOBILE'));
      return;
    }
    const signal = beginScopeRead();
    void perform('Searching customers', async (stillCurrent) => {
      setSearch(null); setCustomer(null); setAccounts([]); setAccountCursor(null);
      setAccountReviewed(false); setAccountCreation(null);
      const criteria: SearchCriteria = { [searchField]: value };
      const result = await searchCustomers(criteria, signal);
      if (stillCurrent()) { syncWorkspace(await getWorkspace(signal)); setSearch(result); }
    });
  }

  function chooseCustomer(id: string) {
    requestNavigation(() => loadCustomer(id));
  }

  function loadCustomer(id: string) {
    const signal = beginScopeRead();
    void perform('Loading customer', async (stillCurrent) => {
      setCustomer(null); setAccounts([]); setAccountCursor(null);
      const current = workspaceRef.current ?? await getWorkspace(signal);
      syncWorkspace(await selectWorkspace('CUSTOMER', id, current.contextVersion, signal));
      const detail = await selectManualCustomer(id, signal);
      if (!stillCurrent()) return;
      const page = await listCustomerAccounts(id, undefined, signal);
      if (!stillCurrent()) return;
      syncWorkspace(await getWorkspace(signal));
      setCustomer(detail); setAccounts(page.items); setAccountCursor(page.nextCursor);
      setAccountReviewed(false); setAccountCreation(null);
      go('customer', detail.customerRef, true);
    });
  }

  function loadMoreAccounts() {
    if (!customer || !accountCursor) return;
    const id = customer.id;
    const cursor = accountCursor;
    const signal = beginScopeRead();
    void perform('Loading accounts', async (stillCurrent) => {
      const page = await listCustomerAccounts(id, cursor, signal);
      if (stillCurrent() && customer.id === id) {
        setAccounts((previous) => [...new Map([...previous, ...page.items].map((account) => [account.id, account])).values()]);
        setAccountCursor(page.nextCursor);
      }
    });
  }

  function chooseAccount(id: string) {
    if (!id || workspaceRef.current?.account?.id === id) return;
    requestNavigation(() => selectAccount(id));
  }

  function selectAccount(id: string) {
    beginScopeRead();
    void perform('Selecting billing account', async (stillCurrent) => {
      const current = workspaceRef.current ?? await getWorkspace();
      const next = await selectWorkspace('ACCOUNT', id, current.contextVersion);
      if (stillCurrent()) {
        syncWorkspace(next); setAccountReviewed(false); setAccountDirty(false);
        const destination = customerTab(screen) ?? 'accounts';
        navigate(workspacePath(destination, undefined, next.customer?.customerRef, next.account?.accountRef), { replace: true, verified: true });
      }
    });
  }

  function askAssistant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assistantInput.trim() || assistantBusy || session !== 'active') return;
    requestNavigation(sendAssistantMessage);
  }

  function sendAssistantMessage() {
    const message = assistantInput.trim();
    if (!message || assistantBusy || session !== 'active') return;
    const started = epoch.current;
    setAssistantBusy(true); setAssistantError(''); setAssistantReply(''); setAssistantSearch(null);
    void sendChat(message).then(async (reply) => {
      if (epoch.current !== started) return;
      const next = await getWorkspace();
      if (epoch.current !== started) return;
      syncWorkspace(next);
      setAssistantReply(reply.message);
      if (reply.result?.type === 'CUSTOMER_SEARCH') setAssistantSearch(reply.result.data);
      if (reply.result?.type === 'CUSTOMER_DETAIL') {
        const detail = reply.result.data;
        const page = await listCustomerAccounts(detail.id);
        if (epoch.current !== started) return;
        setCustomer(detail); setAccounts(page.items); setAccountCursor(page.nextCursor);
        go('customer', detail.customerRef, true);
      }
      if (reply.result?.type === 'REGISTRATION_DRAFT') {
        setDraft(reply.result.data); setForm(fromDraft(reply.result.data)); setReviewedCandidates({});
        go('new-customer');
      }
      setAssistantInput('');
    }).catch((failure: unknown) => {
      if (epoch.current !== started) return;
      if (failure instanceof AgentRequestError && failure.code === 'CHAT_CONTEXT_CHANGED') {
        void getWorkspace().then(syncWorkspace).catch(() => {});
        setAssistantError('The customer or account changed while the assistant was working. Ask again in the current context.');
      } else {
        if (failure instanceof AgentRequestError && failure.status === 401) { expireSession(failure); return; }
        setAssistantError(failure instanceof AgentRequestError ? failure.message : 'The assistant is unavailable. Use the manual CRM controls.');
      }
    }).finally(() => setAssistantBusy(false));
  }

  async function finishAccountCreate(result: AccountSummary, attempt: PendingAccountCreate,
    stillCurrent: () => boolean) {
    if (!stillCurrent()) return;
    try { clearPendingAccount(); setAccountRecoveryNotice(''); }
    catch { setAccountRecoveryNotice('The saved transaction reference could not be cleared from this browser.'); }
    setPendingAccount(null);
    setAccountCreation({ account: result, transactionId: attempt.transactionId });
    setAccountReviewed(false); setAccountDirty(false);
    try {
      const page = await listCustomerAccounts(attempt.customerId);
      if (stillCurrent()) { setAccounts(page.items); setAccountCursor(page.nextCursor); }
    } catch {
      if (stillCurrent()) setAccountRecoveryNotice('The account was created, but the account list could not be refreshed.');
    }
  }

  function createAccount() {
    if (!customer || !accountReviewed || pendingAccount || pending) return;
    void perform('Creating billing account', async (stillCurrent) => {
      const attempt: PendingAccountCreate = {
        customerId: customer.id, customerRef: customer.customerRef, type: accountType,
        transactionId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(),
      };
      try { savePendingAccount(attempt); }
      catch { throw new AgentRequestError('Enable browser session storage before creating an account.', 0); }
      setPendingAccount(attempt); setAccountCreation(null);
      const result = await createManualAccount(attempt);
      await finishAccountCreate(result, attempt, stillCurrent);
    });
  }

  function retryAccount() {
    if (!customer || !pendingAccount || customer.id !== pendingAccount.customerId) return;
    const attempt = pendingAccount;
    void perform('Retrying original account request', async (stillCurrent) => {
      const result = await createManualAccount(attempt);
      await finishAccountCreate(result, attempt, stillCurrent);
    });
  }

  function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    void perform(draft ? 'Updating draft' : 'Creating draft', async (stillCurrent) => {
      const result = draft ? await editManualDraft(draft, attributes(form)) : await createManualDraft(attributes(form));
      if (stillCurrent()) {
        setDraft(result); setForm(fromDraft(result)); setReviewedCandidates({}); setCreation(null);
        syncWorkspace(await getWorkspace());
      }
    });
  }

  function askDiscardRegistration() {
    if (!available || pending || readPendingConfirmation() || pendingAccount || readPendingOrder() || creation) return;
    const saved = workspaceRef.current?.draft;
    if (!draft && saved) {
      void perform('Loading registration before discard', async (stillCurrent) => {
        const current = await getDraft(saved.id);
        if (stillCurrent()) { setDiscardTarget(current); setDiscardError(''); setDiscardUncertain(false); setDiscardOpen(true); }
      });
      return;
    }
    setDiscardTarget(draft); setDiscardError(''); setDiscardUncertain(false); setDiscardOpen(true);
  }

  useEffect(() => {
    if (discardOpen && !discardDialog.current?.open) discardDialog.current?.showModal();
    if (!discardOpen && discardDialog.current?.open) discardDialog.current?.close();
  }, [discardOpen]);

  function confirmDiscardRegistration() {
    if (pending || readPendingConfirmation() || pendingAccount || readPendingOrder() || creation) return;
    const target = discardTarget;
    void perform('Discarding registration', async (stillCurrent) => {
      setDiscardError(''); setDiscardUncertain(!!target);
      try {
        const result = target ? await discardRegistration(target) : null;
        if (!stillCurrent()) return;
        if (result) syncWorkspace(result.workspace);
        setDraft(null); setForm(blankForm); setReviewedCandidates({}); setCreation(null); setRegistrationInAssistant(false);
        setCanRetry(false); setRecoveryNotice(''); setDiscardUncertain(false); setDiscardOpen(false);
        setRegistrationDiscarded(value => value + 1);
        setRegistrationNotice('Registration discarded. No customer or billing account was created by this action.');
        if (screen === 'new-customer') go('customers', undefined, true);
      } catch (failure) {
        const knownRejection = failure instanceof AgentRequestError && failure.status >= 400 && failure.status < 500;
        setDiscardUncertain(!knownRejection);
        setDiscardError(knownRejection ? failure.message : 'Discard could not be verified. The draft is retained here. Retry this same discard request; do not confirm registration.');
        throw failure;
      }
    });
  }

  function reloadDraft() {
    if (!draft) return;
    void perform('Reloading draft', async (stillCurrent) => {
      const result = await getDraft(draft.draftId);
      if (stillCurrent()) { setDraft(result); setForm(fromDraft(result)); setReviewedCandidates({}); }
    });
  }

  function inspectCandidate(id: string) {
    void perform('Loading duplicate candidate', async (stillCurrent) => {
      const detail = await selectManualCustomer(id);
      if (stillCurrent()) setReviewedCandidates((previous) => ({ ...previous, [id]: detail }));
    });
  }

  function recordDistinct() {
    if (!draft || draft.validation.duplicateStatus !== 'REVIEW_REQUIRED' ||
        JSON.stringify(form) !== JSON.stringify(fromDraft(draft)) ||
        draft.validation.matches.some(({ customer: match }) => !reviewedCandidates[match.id])) return;
    void perform('Recording duplicate decision', async (stillCurrent) => {
      const result = await reviewDuplicates(draft);
      if (stillCurrent()) { setDraft(result); setForm(fromDraft(result)); syncWorkspace(await getWorkspace()); }
    });
  }

  function finishConfirmation(result: CreationResult) {
    try { clearPendingConfirmation(); setRecoveryNotice(''); }
    catch { setRecoveryNotice('The browser could not clear the saved transaction reference. It may reappear after refresh.'); }
    setPending(null); setCanRetry(false); setCreation(result); setDraft(null); setForm(blankForm); setReviewedCandidates({});
    const at = epoch.current;
    void getWorkspace().then((next) => { if (epoch.current === at) syncWorkspace(next); }).catch(() => {});
  }

  async function submitConfirmation(attempt: PendingConfirmation, stillCurrent: () => boolean) {
    setCanRetry(false);
    try {
      const result = await confirmDraft(attempt);
      if (stillCurrent()) finishConfirmation(result);
    } catch (failure) {
      if (failure instanceof AgentRequestError && failure.status === 409 && failure.code && rejectionCodes.has(failure.code)) {
        try { clearPendingConfirmation(); } catch { /* Keep the visible error. */ }
        if (stillCurrent()) { setPending(null); setDraft(null); }
      }
      throw failure;
    }
  }

  function startConfirmation() {
    if (!draft || draft.state !== 'READY' || pending || draft.validation.missingFields.length ||
        JSON.stringify(form) !== JSON.stringify(fromDraft(draft)) ||
        draft.validation.fieldErrors.length || !['NONE', 'RESOLVED'].includes(draft.validation.duplicateStatus)) return;
    void perform('Confirming registration', async (stillCurrent) => {
      const attempt: PendingConfirmation = {
        draftId: draft.draftId, version: draft.version, transactionId: crypto.randomUUID(), key: crypto.randomUUID(),
      };
      try { savePendingConfirmation(attempt); }
      catch { throw new AgentRequestError('Enable browser session storage before confirming a registration.', 0); }
      setPending(attempt); setCreation(null);
      await submitConfirmation(attempt, stillCurrent);
    });
  }

  function checkStatus() {
    if (!pending) return;
    const attempt = pending;
    void perform('Checking transaction status', async (stillCurrent) => {
      setCanRetry(false); setRecoveryNotice('');
      try {
        const result = await getTransaction(attempt);
        if (stillCurrent()) finishConfirmation(result);
      } catch (failure) {
        if (!(failure instanceof AgentRequestError && failure.status === 404 && failure.code === 'TRANSACTION_NOT_FOUND')) throw failure;
        try { await getDraft(attempt.draftId); }
        catch (draftFailure) {
          if (draftFailure instanceof AgentRequestError && draftFailure.status === 404 && draftFailure.code === 'DRAFT_NOT_FOUND') {
            if (stillCurrent()) setRecoveryNotice('The original CSR session is required. The transaction reference remains saved.');
            return;
          }
          throw draftFailure;
        }
        if (stillCurrent()) { setCanRetry(true); setRecoveryNotice('No committed outcome is recorded. You may retry this exact confirmation.'); }
      }
    });
  }

  const available = session === 'active' && !busy && !contextualScopeBusy && !commercialBusy;
  const registrationPanel = <LiveRegistration form={form} setForm={setForm} draft={draft} creation={creation} pending={pending} canRetry={canRetry} recoveryNotice={recoveryNotice} reviewedCandidates={reviewedCandidates} disabled={!available || !!pendingOrder} onDiscard={askDiscardRegistration} onSave={saveDraft} onReload={reloadDraft} onInspect={inspectCandidate} onRecordDistinct={recordDistinct} onConfirm={startConfirmation} onCheckStatus={checkStatus} onRetry={() => pending && void perform('Retrying confirmation', (stillCurrent) => submitConfirmation(pending, stillCurrent))} onFindCreated={() => { if (!creation) return; setSearchField('customerRef'); setSearchText(creation.customerRef); setSearch(null); go('customers'); }} />;
  const customerMatches = !!customer && customer.id === workspace?.customer?.id &&
    (!route.customerRef || route.customerRef === workspace.customer.customerRef);
  const accountMatches = !route.accountRef || route.accountRef === workspace?.account?.accountRef;
  const accountRequired = screen !== 'new-subscription' && !!activeTab && !['customer', 'accounts'].includes(activeTab) && !workspace?.account;
  const scopeReady = session === 'active' && customerMatches && accountMatches && !accountRequired && !route.invalid;
  const scopeKey = `${workspace?.customer?.id ?? ''}:${workspace?.account?.id ?? ''}:${workspace?.contextVersion ?? -1}`;
  const intendedAccount = accounts.find((account) => account.accountRef === route.accountRef);
  const creationBlocked = pendingOrder || pending || pendingAccount ? 'Verify the pending CRM confirmation before starting another subscription.'
    : session !== 'active' ? 'An active CRM demo session is required.'
    : customer?.id !== workspace?.customer?.id || customer?.status !== 'ACTIVE' ? 'Select an active customer.'
    : !workspace?.account ? 'Choose a billing account first.'
    : workspace?.account?.status !== 'ACTIVE' ? 'Choose an active billing account for a new subscription.' : '';
  const currentKnownOrder = knownOrder?.customerId === workspace?.customer?.id && knownOrder?.accountId === workspace?.account?.id ? knownOrder : workspace?.order?.accountId === workspace?.account?.id ? workspace?.order ?? null : null;
  const pendingOrderInScope = pendingOrder?.customerId === workspace?.customer?.id && pendingOrder?.accountId === workspace?.account?.id;
  const scopedDetail = !!(subscriptionId || orderId || invoiceId);

  const titles: Record<Screen, string> = {
    home: 'Customer workspace', customers: 'Find a customer', 'new-customer': 'Register a customer',
    customer: 'Customer 360', accounts: 'Billing accounts',
    catalog: 'Product catalog', analytics: 'Evaluation analytics',
    'new-subscription': 'New subscription', matching: 'Match plans', advisor: 'Product Advisor', quote: 'Draft quotation', subscriptions: 'Subscriptions', orders: 'Product orders', resources: 'Resources', billing: 'Billing',
  };
  const crumb: Record<Screen, string> = {
    home: 'Overview', customers: 'Customers', 'new-customer': 'Customers / New',
    customer: 'Customers / ' + (customer?.customerRef ?? 'Select a customer'),
    accounts: 'Customers / ' + (customer?.customerRef ?? 'Select a customer') + ' / Accounts',
    catalog: 'Catalog' + (catalogRef ? ' / ' + catalogRef : ''), analytics: 'Analytics / Evaluation evidence',
    'new-subscription': 'Customers / Subscriptions / New', matching: 'Catalog / Match plans', advisor: 'Catalog / Product Advisor', quote: 'Catalog / Draft quote',
    subscriptions: 'Customers / Subscriptions', orders: 'Customers / Product orders', resources: 'Resources / Inventory', billing: 'Customers / Billing',
  };

  return <div className={`p3-preview p3-live p3-glass-theme p3-cobalt-theme${assistanceOpen ? ' ai-pane-open' : ''}`}>
    <a className="p3-skip" href="#p3-main">Skip to content</a>
    <header className="p3-header"><div className="p3-brand"><span className="p3-brand-mark" aria-hidden="true">P</span><span><strong>POC</strong><small>Telecom CRM</small></span></div>
      <button type="button" className="p3-mobile-menu" aria-expanded={menuOpen} aria-controls="p3-nav" onClick={() => setMenuOpen((open) => !open)}><Glyph name="menu" /> Menu</button>
      <div className="p3-header-right"><span className="p3-preview-pill">MANUAL CRM</span><span className="p3-header-separator" /><span className="p3-avatar" aria-hidden="true">CS</span><span className="p3-header-user">CSR demo</span></div>
    </header>
    <div className="p3-frame"><nav id="p3-nav" className={`p3-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Primary navigation">
      <p className="p3-nav-caption">WORKSPACE</p>
      <button type="button" className={screen === 'home' ? 'is-active' : ''} aria-current={screen === 'home' ? 'page' : undefined} onClick={() => go('home')}><Glyph name="grid" /> Overview</button>
      <button type="button" className={screen === 'customers' || !!activeTab || screen === 'new-customer' ? 'is-active' : ''} aria-current={screen === 'customers' || !!activeTab || screen === 'new-customer' ? 'page' : undefined} onClick={() => go('customers')}><Glyph name="person" /> Customers</button>
      <button type="button" className={screen === 'catalog' ? 'is-active' : ''} aria-current={screen === 'catalog' ? 'page' : undefined} onClick={() => go('catalog')}><Glyph name="grid" /> Catalog</button>
      <button type="button" className={screen === 'resources' ? 'is-active' : ''} aria-current={screen === 'resources' ? 'page' : undefined} onClick={() => go('resources')}><Glyph name="grid" /> Resources</button>
      <button type="button" className={screen === 'analytics' ? 'is-active' : ''} aria-current={screen === 'analytics' ? 'page' : undefined} onClick={() => go('analytics')}><Glyph name="grid" /> Analytics</button>
      <p className="p3-nav-caption cws-tools-caption">PLAN TOOLS</p>
      <button type="button" className={screen === 'matching' ? 'is-active' : ''} aria-current={screen === 'matching' ? 'page' : undefined} onClick={() => go('matching')}><Glyph name="spark" /> Match plans</button>
      <button type="button" className={screen === 'advisor' ? 'is-active' : ''} aria-current={screen === 'advisor' ? 'page' : undefined} onClick={() => go('advisor')}><Glyph name="spark" /> Product Advisor</button>
      <div className="p3-nav-bottom"><a href="/">Open existing CRM agent <Glyph name="arrow" /></a><span>PoC 3 · CRM workspace</span></div>
    </nav><main id="p3-main" className="p3-main">
      <div className="p3-breadcrumb">{activeTab ? `Customers / ${route.customerRef ?? workspace?.customer?.customerRef ?? 'Select a customer'} / ${screen === 'customer' ? 'Overview' : titles[screen]}` : crumb[screen]}</div>
      {!activeTab && <div className="p3-page-heading"><div><p className="p3-eyebrow">{screen === 'advisor' ? 'AI ASSISTED CRM' : 'TRADITIONAL CRM'}</p><h1>{titles[screen]}</h1><p className="p3-subtitle">{screen === 'advisor' ? 'AI helps capture needs; Core CRM verifies every recommendation and price.' : screen === 'catalog' ? 'Browse published commercial definitions without model inference.' : screen === 'matching' || screen === 'quote' ? 'Deterministic plan matching and reviewed draft quotes, without model inference.' : screen === 'subscriptions' ? 'Read operational subscriptions and agreed prices without model inference.' : screen === 'orders' ? 'Review order progress, attempts and recorded fallout.' : screen === 'analytics' ? 'Measured outcomes, sample sizes and deferred findings across rules and AI workflows.' : screen === 'billing' ? 'Read finalized synthetic invoices and compare recorded charges for the selected account.' : 'Manual customer work through Core CRM, without model inference.'}</p></div>{screen === 'customers' && <button type="button" className="p3-primary" onClick={() => go('new-customer')}>New customer <Glyph name="arrow" /></button>}</div>}
      <div className="p3-preview-note" role="status"><span className="p3-note-dot" /> Synthetic PoC · {session === 'active' ? 'Demo CSR session active' : session === 'opening' ? 'Opening demo session' : session === 'expired' ? 'Demo session expired' : 'Demo session unavailable'}{busy ? ` · ${busy}…` : ''}. This is not a signed-in user identity.</div>
      {screen === 'new-customer' && <section className="p3-context-bar" aria-label="New customer registration context"><strong>New customer registration</strong>
        <span>Creates a separate customer and default billing account.</span>
        <span>The previous workspace selection is retained for other CRM tasks.</span></section>}
      {!activeTab && screen !== 'new-customer' && <section className="p3-context-bar" aria-label="Current workspace context"><strong>Current context</strong>
        <span>Customer: {workspace?.customer?.customerRef ?? 'None selected'}</span>
        <span>Account: {workspace?.account?.accountRef ?? 'None selected'}</span>
        <small>Version {workspace?.contextVersion ?? '—'}</small></section>}
      {activeTab && customerMatches && !route.invalid && customer && <CustomerWorkspaceHeader customer={customer}
        accounts={accounts} selected={workspace?.account ?? null} more={!!accountCursor} busy={!!busy}
        disabled={session !== 'active' || contextualScopeBusy || commercialBusy} onSelect={chooseAccount} onMore={loadMoreAccounts} onCustomer={() => go('customers')} />}
      {registrationNotice && <p className="p3-card" role="status">{registrationNotice}</p>}
      {session !== 'active' && <section className="p3-card p3-live-alert" role="alert"><h2>CRM session {session === 'opening' ? 'opening' : 'unavailable'}</h2><p>{session === 'opening' ? 'Please wait.' : 'Customer actions are paused until a demo session is available.'}</p>{session !== 'opening' && <button type="button" className="p3-secondary" onClick={restartSession}>Start a new demo session</button>}</section>}
      {error && <div className="p3-card p3-live-alert" role="alert"><strong>{error.message}</strong>
        {error.code === 'CRM_UNAVAILABLE' && <p>Core CRM is unavailable. Customer actions are paused; retry after the service returns.</p>}
        {error.code === 'MODEL_UNAVAILABLE' && <p>The assistant is unavailable. Use the manual customer and account controls.</p>}
        {error.correlationId && <small>Reference: {error.correlationId}</small>}
        {error.code === 'STALE_DRAFT' && draft && <button type="button" className="p3-secondary" onClick={reloadDraft}>Reload draft</button>}</div>}
      {pending && screen !== 'new-customer' && <div className="p3-card p3-pending-shortcut" role="status"><strong>Registration confirmation is unverified.</strong><p>Return to registration to check the saved transaction before doing another write.</p><button type="button" className="p3-secondary" onClick={() => go('new-customer')}>Open recovery</button></div>}
      {pendingAccount && screen !== 'accounts' && <div className="p3-card p3-pending-shortcut" role="status"><strong>Account creation is unverified.</strong><p>Keep transaction {pendingAccount.transactionId} and return to Accounts for an explicit same-request retry.</p><button type="button" className="p3-secondary" onClick={() => go('accounts')}>Open account recovery</button></div>}
      {pendingOrder && <section className="p3-card cws-order-pending" role="status" aria-label="Pending order recovery">
        <h2>Order confirmation is unverified</h2><p>Keep this original browser session and transaction {pendingOrder.transactionId}. Check its outcome before another write.</p>
        {!pendingOrderInScope && <p>Select the original customer and billing account to recover. Changing session does not transfer ownership.</p>}
        <button className="p3-secondary" disabled={!available || !pendingOrderInScope}
          onClick={() => go('quote', pendingOrder.quoteId)}>Open order recovery</button>
      </section>}
      {activeTab && !pendingOrder && currentKnownOrder && screen !== 'orders' && <section className="p3-card cws-order-progress" role="status">
        <strong>{currentKnownOrder.orderRef} · Last checked: {currentKnownOrder.status}</strong>
        <p>{currentKnownOrder.status === 'COMPLETED' ? 'Simulated fulfilment completed; refresh account subscriptions to read the inventory.' : ['HELD','FAILED'].includes(currentKnownOrder.status) ? 'Activation has not completed. Review recorded order fallout.' : 'Activation pending. Open the order for current progress; no subscription is assumed active.'}</p>
        <button className="p3-secondary" onClick={() => go('orders', currentKnownOrder.id)}>View order progress</button>
      </section>}
      {activeTab && <CustomerTabs active={activeTab} disabled={!available || !customerMatches || route.invalid}
        onTab={(tab) => go(tab)} />}
      {route.invalid ? <section className="p3-card p3-live-alert" role="alert"><h2>Workspace page unavailable</h2>
        <p>Open a permitted customer from search, then choose a customer tab.</p><button className="p3-secondary" onClick={() => go('customers')}>Find customer</button></section>
        : activeTab && !scopeReady ? <section className="p3-card p3-live-alert" role="alert"><h2>{customerMatches ? 'Choose a billing account' : 'Select the customer for this workspace'}</h2>
          <p>{customerMatches ? route.accountRef ? `This link is for ${route.accountRef}. Select that account explicitly or continue with your current selection.` : 'Choose an account in the selector above, or open Accounts to review the available accounts.' : 'Search and select the referenced customer in this demo session before opening its records.'}</p>
          {customerMatches && activeTab === 'subscriptions' && !workspace?.account && <button className="p3-primary" disabled={!available} onClick={() => startSubscription()}>New subscription</button>}
          {customerMatches && intendedAccount && <button className="p3-primary" disabled={!available} onClick={() => chooseAccount(intendedAccount.id)}>Use {intendedAccount.accountRef}</button>}
          {customerMatches && accountCursor && <button className="p3-secondary" disabled={!available} onClick={loadMoreAccounts}>Load more accounts</button>}
          <button className="p3-secondary" disabled={!available} onClick={() => go(customerMatches ? workspace?.account ? activeTab : 'accounts' : 'customers')}>{customerMatches ? workspace?.account ? 'Use current account' : 'Open accounts' : 'Find customer'}</button>
        </section> : <div key={activeTab ? scopeKey : 'global'} id={activeTab ? 'cws-panel' : undefined}
          role={activeTab ? 'tabpanel' : undefined} aria-labelledby={activeTab ? 'cws-tab-' + activeTab : undefined}
          tabIndex={activeTab ? 0 : undefined} className={activeTab ? 'cws-panel' : undefined}
          onChangeCapture={(event) => { if ((screen === 'matching' || screen === 'advisor' || screen === 'new-subscription') && (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement)) setToolDirty(true); }}>
          {activeTab && scopedDetail && screen === 'orders' && <button className="p3-secondary cws-back" type="button" onClick={() => go('orders')}>Back to orders</button>}
      {screen === 'home' && <LiveHome go={go} />}
      {screen === 'customers' && <LiveSearch searchField={searchField} setSearchField={setSearchField} searchText={searchText} setSearchText={setSearchText} results={search} onSearch={findCustomer} onSelect={chooseCustomer} go={go} disabled={!available || !!pending} />}
      {screen === 'new-customer' && registrationPanel}
      {screen === 'customer' && <LiveCustomer360 customer={customer} accounts={accounts} nextCursor={accountCursor} onMore={loadMoreAccounts} go={go} disabled={!available} />}
      {screen === 'subscriptions' && <SubscriptionBrowser workspace={workspace} active={session === 'active'} selectedId={subscriptionId} onOpen={(id) => go('subscriptions', id ?? undefined)} onAccounts={() => go('accounts')} onExpired={expireSession} onNew={() => startSubscription()} creationBlocked={creationBlocked} refreshKey={inventoryRevision} />}
      {screen === 'new-subscription' && workspace && <NewSubscriptionJourney workspace={workspace} active={session === 'active'}
        blocked={creationBlocked} candidate={subscriptionCandidate} onQuote={quoteSaved} onResume={id => go('quote', id, true)}
        onCancel={() => { returnSubscriptionFocus.current = true; go('subscriptions'); }} onAccounts={() => go('accounts')}
        onExpired={expireSession} guard={requestNavigation} onBusy={setCommercialBusy} />}
      {screen === 'subscriptions' && workspace?.quote && !pendingOrder && <section className="p3-card cws-resume-quote">
        <h3>Saved draft quote {workspace.quote.quoteRef}</h3><p>A draft does not activate a subscription. Reopen it to review expiry and explicitly confirm an order.</p>
        <button className="p3-secondary" disabled={!available || !!creationBlocked} onClick={() => go('quote', workspace.quote!.id)}>Resume saved quote review</button></section>}
      {screen === 'resources'  && <ResourceBrowser active={session === 'active'} onExpired={expireSession} />}
      {screen === 'analytics' && <AnalyticsDashboard active={session === 'active'} onExpired={expireSession} />}
      {screen === 'billing' && <><BillingInvoiceWorkspace workspace={workspace} active={session === 'active'}
        invoiceId={invoiceId} onInvoice={(id) => go('billing', id ?? undefined)} onAccounts={() => go('accounts')}
        onExpired={expireSession} /><BillingAnalysisPanel workspace={workspace} active={session === 'active'}
        onExpired={expireSession} /></>}
      {screen === 'accounts' && <LiveAccounts customer={customer} accounts={accounts} nextCursor={accountCursor}
        onMore={loadMoreAccounts} onSelect={chooseAccount} selectedAccountId={workspace?.account?.id ?? null}
        go={go} disabled={!available || !!pending || !!pendingOrder} type={accountType}
        onType={(next) => { setAccountType(next); setAccountReviewed(false); setAccountDirty(true); }} reviewed={accountReviewed}
        onReview={() => { setAccountReviewed(true); setAccountDirty(true); }} onCreate={createAccount} pending={pendingAccount}
        onRetry={retryAccount} creation={accountCreation} recoveryNotice={accountRecoveryNotice} />}
      {screen === 'catalog' && <CatalogBrowser selectedRef={catalogRef} onOpen={(ref) => go('catalog', ref)}
        onBack={() => go('catalog')} active={session === 'active'} onExpired={expireSession} />}
      {screen === 'matching' && <CommercialWorkspace workspace={workspace} active={session === 'active' && !pendingOrder && !pending && !pendingAccount}
        quoteId={null} onQuote={quoteSaved} onBusy={setCommercialBusy} onSelectCustomer={() => go('customers')} onExpired={expireSession} />}
      {(screen === 'quote' || screen === 'orders') && <OrderWorkspace workspace={workspace} active={session === 'active'}
        quoteId={screen === 'quote' ? quoteId : null} orderId={screen === 'orders' ? orderId : null}
        onOrder={orderVerified} onDetail={setKnownOrder} onSubscriptions={openSubscriptions} onBusy={setCommercialBusy} writesBlocked={!!pending || !!pendingAccount}
        onAccounts={() => go('accounts')} onExpired={expireSession} />}
      {screen === 'advisor' && <AdvisorWizard workspace={workspace} active={session === 'active' && !pendingOrder && !pending && !pendingAccount}
        onQuote={quoteSaved} onBusy={setCommercialBusy}
        onSelectCustomer={() => go('customers')} onManual={() => go('matching')} onExpired={expireSession} />}
      </div>}
      <AssistanceDrawer open={assistanceOpen} onOpenChange={setAssistanceOpen}>
      <ContextualAssistant registrationMode={screen === 'new-customer' || registrationInAssistant} visible={assistanceOpen} workspace={workspace} active={session === 'active'} scopeLocked={!!pending || !!pendingAccount || !!readPendingOrder() || !!busy || commercialBusy}
        guard={requestNavigation} onWorkspace={acceptContextualWorkspace} onExpired={expireSession} onScopeBusy={setContextualScopeBusy}
        onSubscription={startSubscription}
        onOpenCustomer={openContextualCustomer}
        onDraft={(next) => { if(pending || ['CANCELLED','EXPIRED','COMMITTED'].includes(next.state))return;setDraft(next);setForm(fromDraft(next));setReviewedCandidates({});setCreation(null);setRegistrationInAssistant(true); }}
        onOpenRegistration={() => requestNavigation(() => setRegistrationInAssistant(true))}
        onCloseRegistration={() => requestNavigation(() => setRegistrationInAssistant(false))}
        registrationComplete={registrationInAssistant && !!creation}
        registrationDiscarded={registrationDiscarded}
        registrationPanel={registrationInAssistant && screen !== 'new-customer' ? registrationPanel : null} />
      </AssistanceDrawer>
      <details className="p3-legacy-assistant" hidden inert><summary>Existing customer search and registration assistant</summary>
      <section className="p3-card p3-context-assistant" aria-labelledby="p3-assistant-heading"><div className="p3-card-head"><div>
        <p className="p3-eyebrow">OPTIONAL AI ASSISTANCE</p><h2 id="p3-assistant-heading">Contextual assistant</h2>
        <p>Uses this demo session's selected customer. Manual CRM actions remain available without the model.</p></div></div>
        <form onSubmit={askAssistant}><label htmlFor="p3-assistant-input">Ask about a customer or registration</label>
          <textarea id="p3-assistant-input" value={assistantInput} onChange={(event) => setAssistantInput(event.target.value)}
            maxLength={4000} rows={3} disabled={assistantBusy || session !== 'active'} />
          <button type="submit" className="p3-primary" disabled={assistantBusy || !assistantInput.trim() || session !== 'active'}>
            {assistantBusy ? 'Thinking…' : 'Ask assistant'}</button></form>
        {assistantError && <p role="alert" className="p3-assistant-error">{assistantError} Manual CRM remains available when the model is offline.</p>}
        {assistantReply && <p role="status" className="p3-assistant-reply">{assistantReply}</p>}
        {assistantSearch && <div className="p3-assistant-results"><h3>Customer matches</h3>
          {assistantSearch.items.length === 0 ? <p>No customers matched.</p> : assistantSearch.items.map((item) =>
            <div key={item.id}><span>{item.fullName} · {item.customerRef} · {item.mobileMasked}</span>
              <button type="button" className="p3-text-action" disabled={!available} onClick={() => chooseCustomer(item.id)}>Select</button></div>)}
          {assistantSearch.hasMore && <p>More customers matched. Refine your search.</p>}</div>}
      </section></details>
      <dialog ref={leaveDialog} className="cws-leave-dialog" aria-labelledby="cws-leave-title"
        onCancel={() => setNavigationRequest(null)}>
        <h2 id="cws-leave-title">Leave unsaved changes?</h2><p>Your local form changes will be discarded. Saved records and transaction references are kept.</p>
        <div className="p3-live-actions"><button type="button" className="p3-secondary" onClick={() => setNavigationRequest(null)}>Stay here</button>
          <button type="button" className="p3-primary" onClick={() => { const action = navigationRequest?.action; discardLocalChanges(); setNavigationRequest(null); action?.(); }}>Discard and continue</button></div>
      </dialog>
      <dialog ref={discardDialog} className="cws-leave-dialog" aria-labelledby="discard-registration-title"
        onCancel={event => { if (discardUncertain || busy) event.preventDefault(); else setDiscardOpen(false); }}>
        <h2 id="discard-registration-title">Discard new customer registration?</h2>
        <p>{discardTarget?.attributes.fullName || form.fullName || 'This new customer'}{discardTarget ? ` · draft version ${discardTarget.version}` : ''}</p>
        <p>This will discard the unfinished registration and remove its form from AI Assistance. Existing customers and accounts will not be deleted.</p>
        {discardError && <p role="alert">{discardError}</p>}
        <div className="p3-live-actions"><button type="button" className="p3-secondary" disabled={!!busy || discardUncertain} onClick={()=>setDiscardOpen(false)}>Keep registration</button>
          <button type="button" className="p3-primary" disabled={!!busy || !!pending || !!pendingAccount || !!pendingOrder} onClick={confirmDiscardRegistration}>{busy==='Discarding registration'?'Discarding…':'Discard registration'}</button></div>
      </dialog>
      <footer className="p3-footer">Synthetic PoC environment <span>•</span> Customer data is loaded from Core CRM on manual screens</footer>
    </main></div>
  </div>;
}

function LiveHome({ go }: { go: (screen: Screen) => void }) {
  return <div className="p3-home-content"><div className="p3-content-primary"><section className="p3-hero"><div><p className="p3-eyebrow">CUSTOMER WORKSPACE</p><h2>Start with the customer.</h2><p>Search, review and register through the traditional CRM path. The model is not involved.</p><button type="button" className="p3-hero-action" onClick={() => go('customers')}>Find a customer <Glyph name="arrow" /></button></div><div className="p3-hero-art" aria-hidden="true"><div className="p3-hero-orbit one"/><div className="p3-hero-orbit two"/><div className="p3-hero-orbit three"/><span>360°</span></div></section><div className="p3-section-heading"><h2>Quick tasks</h2><span>Manual workspace</span></div><div className="p3-quick-grid"><button type="button" className="p3-task-card" onClick={() => go('customers')}><span className="p3-task-icon"><Glyph name="search" /></span><strong>Find customer</strong><small>Search and select an existing record</small><Glyph name="arrow" /></button><button type="button" className="p3-task-card" onClick={() => go('new-customer')}><span className="p3-task-icon"><Glyph name="person" /></span><strong>Register customer</strong><small>Review details and confirm explicitly</small><Glyph name="arrow" /></button></div></div></div>;
}

function LiveSearch({ searchField, setSearchField, searchText, setSearchText, results, onSearch, onSelect, go, disabled }: {
  searchField: SearchField; setSearchField: (field: SearchField) => void; searchText: string; setSearchText: (value: string) => void;
  results: CustomerSearch | null; onSearch: (event: FormEvent<HTMLFormElement>) => void; onSelect: (id: string) => void;
  go: (screen: Screen) => void; disabled: boolean;
}) {
  const [pasteError,setPasteError] = useState('');
  const mobile = searchField === 'mobile';
  const mobileInvalid = mobile && searchText.length > 0 && !isMobileSearchValue(searchText);
  const searchInput = <><input id="p3-search-live" value={searchText}
    onChange={event=>{setPasteError('');setSearchText(event.target.value);}}
    onPaste={event=>{
      if (!mobile) return;
      const input=event.currentTarget;
      const value=searchText.slice(0,input.selectionStart??searchText.length)+event.clipboardData.getData('text')+searchText.slice(input.selectionEnd??searchText.length);
      if (value.length > 10 || /[^0-9]/.test(value)) {event.preventDefault();setPasteError(mobileSearchMessage+' The pasted value was not inserted.');}
    }}
    type={mobile?'tel':'text'} inputMode={mobile?'numeric':undefined} pattern={mobile?'[0-9]{10}':undefined}
    minLength={mobile?10:undefined} maxLength={searchField==='name'?120:mobile?10:64} required
    aria-invalid={mobileInvalid||!!pasteError} aria-describedby={mobile?'p3-mobile-help'+(mobileInvalid||pasteError?' p3-search-validation':''):undefined}
    placeholder={searchField==='name'?'e.g. Priya Sen':mobile?'10-digit mobile number':'e.g. CRM-000034'} />
    {mobile&&<p id="p3-mobile-help">Enter exactly 10 digits (0–9), without spaces or a country code.</p>}
    {(mobileInvalid||pasteError)&&<p id="p3-search-validation" className="p3-validation" role="alert">{pasteError||mobileSearchMessage}</p>}
  </>;
  return <div className="p3-content-grid"><div className="p3-content-primary"><section className="p3-card"><div className="p3-card-head"><div><h2>Customer search</h2><p>Choose a criterion. Results are masked and selecting a customer is a separate step.</p></div></div><form className="p3-live-search" onSubmit={onSearch}><label htmlFor="p3-search-kind">Search by</label><select id="p3-search-kind" value={searchField} onChange={(event) => {setPasteError('');setSearchField(event.target.value as SearchField);}}><option value="name">Name</option><option value="mobile">Mobile number</option><option value="customerRef">Customer reference</option></select><label htmlFor="p3-search-live">Search value</label>{searchInput}<button type="submit" className="p3-primary" disabled={disabled || !searchText.trim() || mobileInvalid || !!pasteError}>Search</button></form></section><div className="p3-section-heading"><h2>Results</h2><span>{results ? `${results.items.length} shown${results.hasMore ? ' · more matched' : ''}` : 'Search to begin'}</span></div><section className="p3-card p3-results" aria-label="Customer results">{results === null ? <div className="p3-empty"><strong>No search yet</strong><p>Enter a customer name, exact mobile number or reference.</p></div> : results.items.length === 0 ? <div className="p3-empty"><strong>No customers matched</strong><p>Refine the search or deliberately start a new registration.</p><button type="button" className="p3-secondary" onClick={() => go('new-customer')}>Register a customer</button></div> : <>{results.hasMore && <p className="p3-live-has-more">More customers matched. Refine your criteria to narrow the list.</p>}{results.items.map((item) => <div className="p3-result-row" key={item.id}><span className="p3-customer-initials">{initials(item.fullName)}</span><div><strong>{item.fullName}</strong><small>{item.customerRef} · {item.mobileMasked}</small></div><button type="button" className="p3-text-action" disabled={disabled} onClick={() => onSelect(item.id)}>View customer <Glyph name="arrow" /></button></div>)}</>}</section></div><aside className="p3-aside"><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">SEARCH BEHAVIOR</p><h2>Deliberate selection</h2><p>Search does not create a customer. Only a selected result can open its details in this demo session.</p></div></aside></div>;
}

function LiveCustomer360({ customer, accounts, nextCursor, onMore, go, disabled }: {
  customer: CustomerDetail | null; accounts: AccountSummary[]; nextCursor: string | null; onMore: () => void;
  go: (screen: Screen) => void; disabled: boolean;
}) {
  if (!customer) return <section className="p3-card p3-live-alert"><h2>Select a customer first</h2><p>Search again to load a permitted customer record. A direct link cannot bypass the current demo session's selection.</p><button type="button" className="p3-secondary" onClick={() => go('customers')}>Find customer</button></section>;
  const defaultAccount = accounts.find((item) => item.isDefault);
  return <div className="p3-content-grid"><section className="p3-card cws-overview" aria-label="Customer overview">
    <p className="p3-eyebrow">CUSTOMER DETAILS</p><h2>Contact and account overview</h2>
    <div className="p3-detail-grid"><div><small>Mobile</small><strong>{customer.mobileMasked}</strong></div>
      <div><small>Email</small><strong>{customer.email || 'Not recorded'}</strong></div>
      <div><small>Primary address</small><strong>{customer.address ? [customer.address.line1, customer.address.city, customer.address.region, customer.address.countryCode].filter(Boolean).join(', ') : 'Not recorded'}</strong></div>
      <div><small>Default account</small><strong>{defaultAccount?.accountRef ?? customer.defaultBillingAccount?.accountRef ?? 'None'}</strong></div>
      <div><small>Billing accounts shown</small><strong>{accounts.length}{nextCursor ? '+' : ''}</strong></div></div>
    <button type="button" className="p3-text-action" onClick={() => go('accounts')}>Manage accounts →</button>
    {nextCursor && <button className="p3-secondary" disabled={disabled} onClick={onMore}>Load more accounts</button>}
  </section><aside className="p3-aside"><section className="p3-side-card p3-side-quiet"><h2>Continue customer work</h2>
    <button type="button" className="p3-text-action" onClick={() => go('subscriptions')}>View subscriptions →</button>
    <button type="button" className="p3-text-action" onClick={() => go('orders')}>View orders →</button>
    <button type="button" className="p3-text-action" onClick={() => go('billing')}>View billing →</button>
  </section></aside></div>;
}

function LiveAccounts({ customer, accounts, nextCursor, onMore, onSelect, selectedAccountId, go, disabled, type, onType, reviewed,
  onReview, onCreate, pending, onRetry, creation, recoveryNotice }: {
  customer: CustomerDetail | null; accounts: AccountSummary[]; nextCursor: string | null;
  onMore: () => void; onSelect: (id: string) => void; selectedAccountId: string | null;
  go: (screen: Screen) => void; disabled: boolean;
  type: 'POSTPAID' | 'PREPAID'; onType: (value: 'POSTPAID' | 'PREPAID') => void;
  reviewed: boolean; onReview: () => void; onCreate: () => void;
  pending: PendingAccountCreate | null; onRetry: () => void;
  creation: { account: AccountSummary; transactionId: string } | null; recoveryNotice: string;
}) {
  if (!customer || pending && pending.customerId !== customer.id) return <section className="p3-card p3-live-alert">
    <h2>{pending ? 'Select the original customer' : 'Select a customer first'}</h2>
    <p>{pending ? `The saved account request belongs to ${pending.customerRef}. Search and select that customer before retrying the original request.`
      : 'Search and select a customer before reading or creating billing accounts.'}</p>
    {pending && <p className="p3-account-transaction">Saved transaction: {pending.transactionId}</p>}
    <button type="button" className="p3-secondary" onClick={() => go('customers')}>Find customer</button>
  </section>;
  return <div className="p3-content-grid"><div className="p3-content-primary">
    {pending && <section className="p3-card p3-live-recovery" role="status"><p className="p3-eyebrow">ACCOUNT OUTCOME UNVERIFIED</p>
      <h2>Retry the original request</h2><p>Customer {pending.customerRef} · {pending.type === 'POSTPAID' ? 'Postpaid' : 'Prepaid'} account</p>
      <p className="p3-account-transaction">Transaction {pending.transactionId}</p>
      <p>A new request could create another account. The original transaction ID and key are saved in this browser session.</p>
      {recoveryNotice && <p className="p3-recovery-notice">{recoveryNotice}</p>}
      <button type="button" className="p3-primary" disabled={disabled} onClick={onRetry}>Retry same account request</button>
    </section>}
    {creation && <section className="p3-card p3-live-success" role="status"><p className="p3-eyebrow">CORE CRM VERIFIED</p>
      <h2>Billing account created</h2><p>{creation.account.accountRef} · {creation.account.type === 'POSTPAID' ? 'Postpaid' : 'Prepaid'} · Non-default</p>
      <p className="p3-account-transaction">Transaction {creation.transactionId}</p>
      {recoveryNotice && <p className="p3-recovery-notice">{recoveryNotice}</p>}</section>}
    <section className="p3-card p3-account-list" aria-label="Selected customer billing accounts">
      <div className="p3-card-head p3-account-list-heading"><div><h2>Current billing accounts</h2><p>{nextCursor ? `${accounts.length}+` : accounts.length} shown</p></div></div>
      {accounts.length ? accounts.map((account) => <div className="p3-account-row" key={account.id}>
        <span className="p3-account-icon"><Glyph name="wallet" /></span><div><strong>{account.accountRef}</strong>
        <small>{account.type === 'POSTPAID' ? 'Postpaid' : 'Prepaid'} · {account.status.toLowerCase()}</small></div>
        {account.isDefault && <span className="p3-default-badge">Default</span>}
        <button type="button" className="p3-text-action" disabled={disabled} aria-pressed={selectedAccountId === account.id}
          onClick={() => onSelect(account.id)}>{selectedAccountId === account.id ? 'Selected' : 'Select account'}</button></div>)
        : <p className="p3-live-empty">No billing accounts are recorded for this customer.</p>}
      {nextCursor && <button type="button" className="p3-secondary p3-more" disabled={disabled} onClick={onMore}>Load more accounts</button>}
    </section>
    <section className="p3-card"><p className="p3-eyebrow">NEW ACCOUNT</p><h2>Create another billing account</h2>
      <p>The new account uses the customer's current default billing address. It remains non-default and creates no subscription or bill.</p>
      <div className="p3-account-choice"><label htmlFor="p3-account-type">Account type</label>
        <select id="p3-account-type" value={type} disabled={disabled || !!pending || customer.status !== 'ACTIVE'}
          onChange={(event) => onType(event.target.value as 'POSTPAID' | 'PREPAID')}>
          <option value="POSTPAID">Postpaid</option><option value="PREPAID">Prepaid</option></select></div>
      {reviewed && <div className="p3-account-review" role="status"><strong>Review this action</strong>
        <p>Create one {type === 'POSTPAID' ? 'postpaid' : 'prepaid'} billing account for {customer.customerRef}.
          The current default account remains the default.</p></div>}
      <div className="p3-live-actions"><button type="button" className="p3-secondary" disabled={disabled || !!pending || customer.status !== 'ACTIVE'}
        onClick={onReview}>Review account</button>
        <button type="button" className="p3-primary" disabled={disabled || !!pending || !reviewed || customer.status !== 'ACTIVE'}
          onClick={onCreate}>Confirm account creation</button></div>
    </section>
  </div><aside className="p3-aside"><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">TRUSTED ACTION</p>
    <h2>One request, one account.</h2><p>Confirmation uses a saved transaction ID and idempotency key. If its response is lost, retry only that saved request.</p>
    <p>No model inference is used for account creation.</p></div></aside></div>;
}

function LiveRegistration({ form, setForm, draft, creation, pending, canRetry, recoveryNotice, reviewedCandidates,
  disabled, onDiscard, onSave, onReload, onInspect, onRecordDistinct, onConfirm, onCheckStatus, onRetry, onFindCreated }: {
  form: FormValues; setForm: (value: FormValues) => void; draft: Draft | null; creation: CreationResult | null;
  pending: PendingConfirmation | null; canRetry: boolean; recoveryNotice: string; reviewedCandidates: Record<string, CustomerDetail>;
  disabled: boolean; onDiscard: () => void; onSave: (event: FormEvent<HTMLFormElement>) => void; onReload: () => void;
  onInspect: (id: string) => void; onRecordDistinct: () => void; onConfirm: () => void;
  onCheckStatus: () => void; onRetry: () => void; onFindCreated: () => void;
}) {
  const set = (field: keyof FormValues, value: string) => setForm({ ...form, [field]: value });
  const editable = !pending && draft?.state !== 'COMMITTED';
  const unsaved = !!draft && JSON.stringify(form) !== JSON.stringify(fromDraft(draft));
  const reviewNeeded = draft?.validation.duplicateStatus === 'REVIEW_REQUIRED';
  const allCandidatesReviewed = !!draft && draft.validation.matches.length > 0 &&
    draft.validation.matches.every(({ customer }) => !!reviewedCandidates[customer.id]);
  const ready = draft?.state === 'READY' && !unsaved && !draft.validation.missingFields.length && !draft.validation.fieldErrors.length &&
    ['NONE', 'RESOLVED'].includes(draft.validation.duplicateStatus);
  return <div className="p3-content-grid"><div className="p3-content-primary">
    {pending && <section className="p3-card p3-live-recovery" role="status"><p className="p3-eyebrow">CONFIRMATION UNVERIFIED</p><h2>Check the original transaction</h2><p>Transaction reference <strong>{pending.transactionId}</strong></p><p>Draft version {pending.version}. Do not send a new confirmation while this outcome is unknown.</p>{recoveryNotice && <p className="p3-recovery-notice">{recoveryNotice}</p>}<div className="p3-live-actions"><button type="button" className="p3-primary" disabled={disabled} onClick={onCheckStatus}>Check status</button>{canRetry && <button type="button" className="p3-secondary" disabled={disabled} onClick={onRetry}>Retry same confirmation</button>}</div></section>}
    {creation && <section className="p3-card p3-live-success" role="status"><p className="p3-eyebrow">CORE CRM VERIFIED</p><h2>Customer created</h2><p>{creation.customerRef} · Default billing account {creation.billingAccountRef}</p><p>Transaction reference {creation.transactionId}</p><button type="button" className="p3-secondary" onClick={onFindCreated}>Find this customer</button></section>}
    <section className="p3-card"><div className="p3-card-head"><div><p className="p3-eyebrow">STEP 1 · CUSTOMER DETAILS</p><h2>{draft ? 'Edit registration draft' : 'Enter customer details'}</h2><p>Use fictional details and a DEMO- identity reference.</p></div>{draft && <span className="p3-draft-badge">Draft v{draft.version}</span>}{!creation && <button type="button" className="p3-secondary" disabled={disabled || !!pending || draft?.state==='COMMITTED'} onClick={onDiscard}>Discard registration</button>}</div><form className="p3-live-form" onSubmit={onSave}><div className="p3-form-grid">
      <label>Full name<input value={form.fullName} onChange={(event) => set('fullName', event.target.value)} maxLength={120} disabled={!editable || disabled} required /></label>
      <label>Mobile number<input value={form.mobile} onChange={(event) => set('mobile', event.target.value)} maxLength={32} disabled={!editable || disabled} required /></label>
      <label>Email (optional)<input type="email" value={form.email} onChange={(event) => set('email', event.target.value)} maxLength={254} disabled={!editable || disabled} /></label>
      <label>Synthetic identity reference<input value={form.identityRef} onChange={(event) => set('identityRef', event.target.value)} placeholder="DEMO-EXAMPLE" maxLength={40} disabled={!editable || disabled} required /></label>
      <label className="p3-form-wide">Address line 1<input value={form.line1} onChange={(event) => set('line1', event.target.value)} maxLength={120} disabled={!editable || disabled} required /></label>
      <label>Address line 2 (optional)<input value={form.line2} onChange={(event) => set('line2', event.target.value)} maxLength={120} disabled={!editable || disabled} /></label>
      <label>City<input value={form.city} onChange={(event) => set('city', event.target.value)} maxLength={80} disabled={!editable || disabled} required /></label>
      <label>Region (optional)<input value={form.region} onChange={(event) => set('region', event.target.value)} maxLength={80} disabled={!editable || disabled} /></label>
      <label>Postal code (optional)<input value={form.postalCode} onChange={(event) => set('postalCode', event.target.value)} maxLength={20} disabled={!editable || disabled} /></label>
      <label>Country code<input value={form.countryCode} onChange={(event) => set('countryCode', event.target.value)} maxLength={2} disabled={!editable || disabled} required /></label>
    </div><div className="p3-live-actions"><button type="submit" className="p3-primary" disabled={!editable || disabled}>{draft ? 'Save draft changes' : 'Create review draft'}</button>{draft && <button type="button" className="p3-secondary" disabled={disabled} onClick={onReload}>Reload draft</button>}</div></form></section>
    {draft && <section className="p3-card p3-review-card"><div className="p3-card-head"><div><p className="p3-eyebrow">STEP 2 · SERVER VALIDATION</p><h2>Review draft</h2></div><span className="p3-draft-badge">{draft.state} · v{draft.version}</span></div><p>Core CRM returned the current draft state. The reviewed version must remain unchanged before confirmation.</p>{unsaved && <p className="p3-validation">Save the changes above before reviewing or confirming this draft.</p>}{draft.validation.missingFields.length > 0 && <p className="p3-validation">Missing: {draft.validation.missingFields.join(', ')}</p>}{draft.validation.fieldErrors.length > 0 && <ul className="p3-validation">{draft.validation.fieldErrors.map((item) => <li key={item.field + item.code}>{item.field}: {item.message}</li>)}</ul>}{draft.validation.duplicateStatus === 'HARD_DUPLICATE' && <p className="p3-validation">An identity match blocks creation. This draft cannot be confirmed.</p>}{draft.validation.matches.map(({ customer: match, matchedBy }) => <div className="p3-duplicate" key={match.id}><span className="p3-customer-initials">{initials(match.fullName)}</span><div><strong>{match.fullName}</strong><small>{match.customerRef} · Matched by {matchedBy.join(', ')}</small></div><button type="button" className="p3-text-action" disabled={disabled} onClick={() => onInspect(match.id)}>View existing</button></div>)}{Object.values(reviewedCandidates).map((candidate) => <div className="p3-reviewed-candidate" key={candidate.id}><strong>Existing customer reviewed: {candidate.customerRef}</strong><p>{candidate.fullName} · {candidate.mobileMasked} · {candidate.status}</p></div>)}{reviewNeeded && <div className="p3-live-actions"><button type="button" className="p3-secondary" disabled={disabled || unsaved || !allCandidatesReviewed} onClick={onRecordDistinct}>Record distinct customer</button></div>}{draft.validation.duplicateStatus === 'RESOLVED' && <p className="p3-reviewed-candidate">Distinct customer decision recorded for this draft version.</p>}</section>}
  </div><aside className="p3-aside"><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">STEP 3 · TRUSTED ACTION</p><h2>Confirm deliberately</h2><p>{draft ? `Review ${draft.attributes.fullName ?? 'the customer'}, draft version ${draft.version}, before confirmation.` : 'Create and review a draft before confirmation.'}</p>{draft && <dl className="p3-confirm-summary"><dt>Mobile</dt><dd>{draft.attributes.mobile ?? '—'}</dd><dt>Identity reference</dt><dd>{draft.attributes.identityRef ?? '—'}</dd><dt>Primary address</dt><dd>{draft.attributes.address ? [draft.attributes.address.line1, draft.attributes.address.city, draft.attributes.address.countryCode].filter(Boolean).join(', ') : '—'}</dd></dl>}<button type="button" className="p3-primary p3-confirm-button" disabled={!ready || disabled || !!pending} onClick={onConfirm}>Confirm registration</button><p className="p3-live-small">A stored transaction result is required before success is shown. After an uncertain response, check status and retry only with the saved key.</p></div></aside></div>;
}
