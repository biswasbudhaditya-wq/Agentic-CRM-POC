import type { Address, CreationResult, CustomerDetail, CustomerSearch, CustomerSummary, Draft } from './crmRecords';

function CustomerLabel({ customer }: { customer: CustomerSummary }) {
  return <><strong>{customer.fullName}</strong><span>{customer.customerRef} · {customer.mobileMasked}</span></>;
}

function AddressFields({ address }: { address: Address | null }) {
  return (
    <>
      <dt>Address line 1</dt><dd>{address?.line1 || '—'}</dd>
      <dt>Address line 2</dt><dd>{address?.line2 || '—'}</dd>
      <dt>City</dt><dd>{address?.city || '—'}</dd>
      <dt>Region</dt><dd>{address?.region || '—'}</dd>
      <dt>Postal code</dt><dd>{address?.postalCode || '—'}</dd>
      <dt>Country code</dt><dd>{address?.countryCode || '—'}</dd>
    </>
  );
}

export function SearchCard({ search, disabled, select }: {
  search: CustomerSearch;
  disabled: boolean;
  select: (id: string) => void;
}) {
  return (
    <section className="record-card" aria-labelledby="search-heading">
      <h2 id="search-heading">Customer search</h2>
      {!search.items.length && <p>No customers matched. Try a different name, mobile number, or reference.</p>}
      {search.hasMore && <p>More customers matched. Refine the search to narrow the results.</p>}
      {search.items.length > 0 && (
        <ul className="candidate-list">
          {search.items.map((customer) => (
            <li key={customer.id}>
              <div><CustomerLabel customer={customer} /></div>
              <button type="button" className="secondary" disabled={disabled} onClick={() => select(customer.id)}
                aria-label={'View ' + customer.fullName + ', ' + customer.customerRef}>View</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function CustomerCard({ customer }: { customer: CustomerDetail }) {
  return (
    <section className="record-card" aria-labelledby="customer-heading">
      <h2 id="customer-heading">{customer.fullName}</h2>
      <dl className="record-fields">
        <dt>Customer reference</dt><dd>{customer.customerRef}</dd>
        <dt>Status</dt><dd>{customer.status}</dd>
        <dt>Mobile</dt><dd>{customer.mobileMasked}</dd>
        <dt>Email</dt><dd>{customer.email || '—'}</dd>
        <AddressFields address={customer.address} />
        <dt>Default billing account</dt><dd>{customer.defaultBillingAccount?.accountRef || '—'}</dd>
        {customer.defaultBillingAccount && <><dt>Account status</dt><dd>{customer.defaultBillingAccount.status}</dd></>}
      </dl>
    </section>
  );
}

const fieldLabels: Record<string, string> = {
  fullName: 'Full name', mobile: 'Mobile', identityRef: 'Identity reference', email: 'Email',
  'address.line1': 'Address line 1', 'address.line2': 'Address line 2', 'address.city': 'City',
  'address.region': 'Region', 'address.postalCode': 'Postal code', 'address.countryCode': 'Country code',
};

const duplicateReasons: Record<string, string> = {
  IDENTITY_REF: 'Identity reference', MOBILE: 'Mobile', FULL_NAME: 'Full name',
};

const draftStates: Record<Draft['state'], string> = {
  INCOMPLETE: 'Incomplete', READY: 'Ready for review', BLOCKED: 'Blocked',
  COMMITTED: 'Committed', EXPIRED: 'Expired', CANCELLED: 'Cancelled',
};

export function DraftCard({ draft, disabled, needsReload, select, reload, approveDistinct, confirm }: {
  draft: Draft;
  disabled: boolean;
  needsReload: boolean;
  select: (id: string) => void;
  reload: () => void;
  approveDistinct: () => void;
  confirm: () => void;
}) {
  const { attributes, validation, state } = draft;
  const editable = state === 'INCOMPLETE' || state === 'BLOCKED' || state === 'READY';
  const duplicateReview = editable && validation.duplicateStatus === 'REVIEW_REQUIRED';
  const ready = state === 'READY' && (validation.duplicateStatus === 'NONE' || validation.duplicateStatus === 'RESOLVED') &&
    validation.missingFields.length === 0 && validation.fieldErrors.length === 0;
  return (
    <section className="record-card" aria-labelledby="draft-heading">
      <header className="record-heading">
        <h2 id="draft-heading">Registration draft</h2>
        <span>Version {draft.version}</span>
      </header>
      <p className="record-status"><strong>{draftStates[state]}</strong></p>
      <dl className="record-fields">
        <dt>Full name</dt><dd>{attributes.fullName || '—'}</dd>
        <dt>Mobile</dt><dd>{attributes.mobile || '—'}</dd>
        <dt>Identity reference</dt><dd>{attributes.identityRef || '—'}</dd>
        <dt>Email</dt><dd>{attributes.email || '—'}</dd>
        <AddressFields address={attributes.address} />
      </dl>
      {validation.missingFields.length > 0 && <p>Missing fields: {validation.missingFields.map((field) => fieldLabels[field] ?? field).join(', ')}.</p>}
      {validation.fieldErrors.length > 0 && (
        <ul className="validation-list">
          {validation.fieldErrors.map(({ field, code, message }) =>
            <li key={field + ':' + code}><strong>{fieldLabels[field] ?? field}</strong> · {message}</li>)}
        </ul>
      )}
      {editable && <p>Send corrections in chat. For an address change, include the complete updated address.</p>}
      {validation.matches.length > 0 && (
        <div className="duplicate-findings">
          <h3>Duplicate findings</h3>
          {validation.duplicateStatus === 'HARD_DUPLICATE' && <p>The identity reference belongs to an existing customer. This draft cannot be confirmed.</p>}
          {duplicateReview && <p>Review every match before recording that this is a distinct customer.</p>}
          {validation.duplicateStatus === 'RESOLVED' && <p>Distinct customer decision recorded for this draft version.</p>}
          <ul className="candidate-list">
            {validation.matches.map(({ customer, matchedBy }) => (
              <li key={customer.id}>
                <div>
                  <CustomerLabel customer={customer} />
                  <span>Matched by {matchedBy.map((reason) => duplicateReasons[reason] ?? reason).join(', ')}.</span>
                </div>
                {editable && <button type="button" className="secondary" disabled={disabled || needsReload}
                  onClick={() => select(customer.id)}
                  aria-label={'View existing customer ' + customer.fullName + ', ' + customer.customerRef}>View existing</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {needsReload && <p>Reload the current draft and review its values before taking action.</p>}
      <div className="record-actions">
        <button type="button" className="secondary" disabled={disabled} onClick={reload}>Reload draft</button>
        {duplicateReview && <button type="button" disabled={disabled || needsReload || !validation.matches.length}
          onClick={approveDistinct}>Record distinct customer</button>}
        {ready && <button type="button" disabled={disabled || needsReload} onClick={confirm}>Confirm registration</button>}
      </div>
    </section>
  );
}

export function CreationCard({ result }: { result: CreationResult }) {
  return (
    <section className="record-card" aria-labelledby="created-heading" role="status">
      <h2 id="created-heading">Customer created</h2>
      <dl className="record-fields">
        <dt>Customer reference</dt><dd>{result.customerRef}</dd>
        <dt>Default billing account</dt><dd>{result.billingAccountRef}</dd>
        <dt>Transaction reference</dt><dd>{result.transactionId}</dd>
      </dl>
    </section>
  );
}
