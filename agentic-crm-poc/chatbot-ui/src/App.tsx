import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AgentRequestError, confirmDraft, getDraft, getTransaction, openSession,
  reviewDuplicates, selectCustomer, sendChat, MAX_MESSAGE_LENGTH,
} from './agentApi';
import { clearPendingConfirmation, readPendingConfirmation, savePendingConfirmation, type PendingConfirmation } from './confirmation';
import type { CreationResult, CustomerDetail, CustomerSearch, Draft } from './crmRecords';
import { CreationCard, CustomerCard, DraftCard, SearchCard } from './Records';
import { BillingWorkspace } from './BillingWorkspace';
import { submitOnEnter } from './keyboard';

type Session = 'opening' | 'active' | 'unavailable' | 'expired';
type Message = { id: string; role: 'csr' | 'agent'; message: string };

const confirmationRejections = new Set([
  'STALE_DRAFT', 'DRAFT_NOT_READY', 'DRAFT_EXPIRED', 'DRAFT_CANCELLED', 'DRAFT_ALREADY_COMMITTED',
  'DUPLICATE_IDENTITY', 'DUPLICATE_REVIEW_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'TRANSACTION_ID_CONFLICT',
]);

const sessionLabels: Record<Session, string> = {
  opening: 'Opening session',
  active: 'Session active',
  unavailable: 'Session unavailable',
  expired: 'Session expired',
};

export function App() {
  const [mode, setMode] = useState<'crm' | 'billing'>('crm');
  const [session, setSession] = useState<Session>('opening');
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [activity, setActivity] = useState('');
  const [search, setSearch] = useState<CustomerSearch | null>(null);
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [rejectedDraftId, setRejectedDraftId] = useState<string | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  const [creation, setCreation] = useState<CreationResult | null>(null);
  const [pending, setPending] = useState(readPendingConfirmation);
  const [canRetryConfirmation, setCanRetryConfirmation] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [error, setError] = useState<AgentRequestError | null>(null);
  const opening = useRef<{ attempt: number; request: Promise<void> } | null>(null);
  const inFlight = useRef(false);
  const transcriptEnd = useRef<HTMLDivElement>(null);
  const sending = activity === 'Sending message';
  const available = session === 'active' && !activity;
  const workspaceLocked = !available || pending !== null;

  useEffect(() => {
    let active = true;
    if (opening.current?.attempt !== sessionAttempt) {
      opening.current = { attempt: sessionAttempt, request: openSession() };
    }
    void opening.current.request.then(() => {
      if (active) setSession('active');
    }, (failure: AgentRequestError) => {
      if (active) {
        setSession('unavailable');
        setError(failure);
      }
    });
    return () => { active = false; };
  }, [sessionAttempt]);

  useEffect(() => {
    if (messages.length || sending) transcriptEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, sending]);

  function restartSession() {
    if (session === 'expired') {
      setMessages([]);
      setInput('');
      setSearch(null);
      setCustomer(null);
      setDraft(null);
      setRejectedDraftId(null);
      setCreation(null);
      setNeedsReload(false);
      setCanRetryConfirmation(false);
    }
    setError(null);
    setSession('opening');
    setSessionAttempt((attempt) => attempt + 1);
  }

  function expireSession(failure: AgentRequestError) {
    setError(failure);
    setSession('expired');
    setCanRetryConfirmation(false);
  }

  async function perform(label: string, action: () => Promise<void>) {
    if (session !== 'active' || inFlight.current) return;
    inFlight.current = true;
    setActivity(label);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (failure instanceof AgentRequestError) {
        if (failure.status === 401 && failure.code === 'SESSION_REQUIRED') {
          expireSession(failure);
        } else {
          setError(failure);
        }
      } else {
        setError(new AgentRequestError('The request failed. Try again when the agent is reachable.', 0));
      }
    } finally {
      inFlight.current = false;
      setActivity('');
    }
  }

  function showDraft(current: Draft) {
    setDraft(current);
    setNeedsReload(false);
    setRejectedDraftId(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = input.trim();
    if (workspaceLocked || !message || message.length > MAX_MESSAGE_LENGTH) return;
    void perform('Sending message', async () => {
      setInput('');
      setMessages((previous) => [...previous, { id: crypto.randomUUID(), role: 'csr', message }]);
      try {
        const { message: reply, result } = await sendChat(message);
        setMessages((previous) => [...previous, { id: crypto.randomUUID(), role: 'agent', message: reply }]);
        if (result?.type === 'CUSTOMER_SEARCH') {
          setSearch(result.data);
          setCustomer(null);
        }
        if (result?.type === 'CUSTOMER_DETAIL') setCustomer(result.data);
        if (result?.type === 'REGISTRATION_DRAFT') showDraft(result.data);
        if (result?.type === 'CREATION_STATUS') setCreation(result.data);
      } catch (failure) {
        if (draft) setNeedsReload(true);
        throw failure;
      }
    });
  }

  function chooseCustomer(id: string) {
    void perform('Loading customer', async () => {
      setCustomer(null);
      setCustomer(await selectCustomer(id));
    });
  }

  function reloadDraft(id: string) {
    void perform('Reloading draft', async () => {
      setNeedsReload(true);
      showDraft(await getDraft(id));
    });
  }

  function approveDistinct(current: Draft) {
    void perform('Recording duplicate decision', async () => {
      setNeedsReload(true);
      showDraft(await reviewDuplicates(current));
    });
  }

  function finishConfirmation(result?: CreationResult) {
    try {
      clearPendingConfirmation();
      setRecoveryNotice('');
    } catch {
      setRecoveryNotice('The browser could not clear the saved transaction reference. It may appear again after refresh.');
    }
    setPending(null);
    setCanRetryConfirmation(false);
    if (result) {
      setCreation(result);
      setDraft((current) => current?.draftId === result.draftId ? null : current);
    } else {
      setNeedsReload(true);
    }
  }

  async function submitConfirmation(attempt: PendingConfirmation) {
    setCanRetryConfirmation(false);
    setRecoveryNotice('');
    try {
      finishConfirmation(await confirmDraft(attempt));
    } catch (failure) {
      if (failure instanceof AgentRequestError && failure.status === 409 &&
          failure.code && confirmationRejections.has(failure.code)) {
        finishConfirmation();
        setRejectedDraftId(attempt.draftId);
      }
      throw failure;
    }
  }

  function startConfirmation(current: Draft) {
    if (workspaceLocked || needsReload || current.state !== 'READY') return;
    void perform('Confirming registration', async () => {
      const attempt = {
        draftId: current.draftId, version: current.version,
        transactionId: crypto.randomUUID(), key: crypto.randomUUID(),
      };
      try {
        savePendingConfirmation(attempt);
      } catch {
        throw new AgentRequestError('The browser could not save recovery references. Enable session storage before confirming.', 0);
      }
      setPending(attempt);
      setCreation(null);
      await submitConfirmation(attempt);
    });
  }

  function checkStatus(attempt: PendingConfirmation) {
    void perform('Checking transaction status', async () => {
      setCanRetryConfirmation(false);
      setRecoveryNotice('');
      try {
        finishConfirmation(await getTransaction(attempt));
      } catch (failure) {
        if (!(failure instanceof AgentRequestError && failure.status === 404 && failure.code === 'TRANSACTION_NOT_FOUND')) {
          throw failure;
        }
        // A 404 also covers a different session. Verify draft ownership before enabling replay.
        try {
          await getDraft(attempt.draftId);
        } catch (draftFailure) {
          if (draftFailure instanceof AgentRequestError && draftFailure.status === 404 && draftFailure.code === 'DRAFT_NOT_FOUND') {
            setRecoveryNotice('The original CSR session is required to recover this transaction. The reference is still saved.');
            return;
          }
          throw draftFailure;
        }
        setRecoveryNotice('Core CRM has no recorded outcome yet. You can check again or retry this confirmation.');
        setCanRetryConfirmation(true);
      }
    });
  }

  return (
    <>
      <header className="topbar">
        <div className="workspace-width topbar-content">
          <span className="wordmark"><span className="brand-mark" aria-hidden="true" />Telecom CRM</span>
        </div>
      </header>
      <main className="workspace-width workspace">
        <h1>CSR workspace</h1>
        <div className="workspace-modes" role="group" aria-label="Workspace mode">
          <button type="button" className="secondary" aria-pressed={mode === 'crm'} onClick={() => setMode('crm')}>CRM agent</button>
          <button type="button" className="secondary" aria-pressed={mode === 'billing'} disabled={workspaceLocked}
            onClick={() => { if (!inFlight.current && !pending) setMode('billing'); }}>Billing investigation</button>
        </div>
        {mode === 'billing' && <BillingWorkspace session={session} customer={customer}
          onSessionExpired={expireSession} restartSession={restartSession} />}
        <div className="workspace-layout" hidden={mode !== 'crm'}>
          <section className="chat-panel" aria-labelledby="chat-heading">
            <div className="chat-header">
              <h2 id="chat-heading">CRM agent</h2>
              <p className="connection-status" role="status" data-state={session}>
                <span className="status-indicator" aria-hidden="true" />
                {sessionLabels[session]}
              </p>
            </div>
            <div className="transcript" role="log" aria-label="Conversation" aria-relevant="additions text" tabIndex={0}>
              {!messages.length && (
                <p className="chat-empty">Ask the agent to find a customer or start a registration draft.</p>
              )}
              {messages.map((entry) => (
                <div className="chat-turn" data-role={entry.role} key={entry.id}>
                  <span className="chat-speaker">{entry.role === 'csr' ? 'You' : 'CRM agent'}</span>
                  <p className="chat-message">{entry.message}</p>
                </div>
              ))}
              {sending && <p className="chat-pending">CRM agent is working…</p>}
              <div ref={transcriptEnd} />
            </div>
            {activity && !sending && <p className="workspace-notice" role="status">{activity}…</p>}
            {error && (
              <div className="chat-alert" role="alert">
                <p>{error.message}</p>
                {error.correlationId && <p className="trace-id">Reference: {error.correlationId}</p>}
                {(session === 'unavailable' || session === 'expired') && (
                  <button type="button" onClick={restartSession}>
                    {session === 'expired' ? 'Start new session' : 'Retry session'}
                  </button>
                )}
              </div>
            )}
            <form className="chat-form" onSubmit={submit}>
              <label htmlFor="chat-message">Message</label>
              <div className="composer">
                <textarea id="chat-message" rows={3} maxLength={MAX_MESSAGE_LENGTH} value={input}
                  placeholder="Find Priya Sen"
                  disabled={session !== 'active' || pending !== null}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={submitOnEnter} />
                <button type="submit" disabled={workspaceLocked || !input.trim()}>
                  {sending ? 'Sending…' : 'Send'}
                </button>
              </div>
            </form>
          </section>
          {(pending || creation || draft || rejectedDraftId || search || customer || recoveryNotice) && (
            <aside className="workspace-records" aria-label="CRM records">
              {pending && (
                <section className="record-card" aria-labelledby="recovery-heading">
                  <h2 id="recovery-heading">{activity === 'Confirming registration' ? 'Confirming registration' : 'Confirmation unverified'}</h2>
                  <p>Transaction reference <strong className="transaction-ref">{pending.transactionId}</strong></p>
                  <div className="record-actions">
                    <button type="button" disabled={!available} onClick={() => checkStatus(pending)}>Check status</button>
                    {canRetryConfirmation && <button type="button" className="secondary" disabled={!available}
                      onClick={() => void perform('Confirming registration', () => submitConfirmation(pending))}>Retry confirmation</button>}
                  </div>
                </section>
              )}
              {recoveryNotice && <p className="record-card" role="status">{recoveryNotice}</p>}
              {creation && <CreationCard result={creation} />}
              {rejectedDraftId && !draft && !pending && (
                <section className="record-card" aria-labelledby="review-again-heading">
                  <h2 id="review-again-heading">Review registration again</h2>
                  <p>Reload the current draft to see any changes before confirming.</p>
                  <button type="button" className="secondary" disabled={workspaceLocked}
                    onClick={() => reloadDraft(rejectedDraftId)}>Reload draft</button>
                </section>
              )}
              {draft && !pending && <DraftCard draft={draft} disabled={workspaceLocked} needsReload={needsReload}
                select={chooseCustomer} reload={() => reloadDraft(draft.draftId)} approveDistinct={() => approveDistinct(draft)}
                confirm={() => startConfirmation(draft)} />}
              {customer && <CustomerCard customer={customer} />}
              {search && <SearchCard search={search} disabled={workspaceLocked} select={chooseCustomer} />}
            </aside>
          )}
        </div>
      </main>
    </>
  );
}
