import type { CatalogPage } from './catalogApi';

const labels: Record<string,string> = {
  familyGroupRef:'Family group',familyLineCount:'Lines in group',familySharedDataGb:'Shared group data (GB)',
  familyMemberRole:'Component role',dataGb:'Data allowance (GB)',ottTier:'OTT tier',
  roamingZone:'Roaming zone',roamingDataGb:'Roaming data (GB)',roamingDays:'Roaming validity (days)',addonCategory:'Add-on category',
};
export function ContextualCatalogFacts({data}:{data:CatalogPage}) {
  return <><p>Catalog revision: {data.catalogRevision}</p>
    {data.items.length===0&&<p>No active published offering matched this lookup.</p>}
    <ul className="ca-catalog-facts">{data.items.map(o=><li key={o.id}>
      <h4>{o.offeringRef} · {o.name}</h4>
      <p>{o.connectionType} · {o.role.replaceAll('_',' ')} · effective {o.validFrom} to {o.validTo??'open ended'}</p>
      <dl className="ca-facts">{Object.entries(o.characteristics).map(([key,value])=><div className="ca-catalog-fact" key={key}>
        <dt>{labels[key]??key}</dt><dd>{typeof value==='string'||typeof value==='number'?String(value):JSON.stringify(value)}</dd>
      </div>)}</dl>
      {o.charges.length===0?<p>No charge is defined on this component; this does not establish that the complete product is free.</p>:
        <ul>{o.charges.map((c,i)=><li key={i}><strong>INR {c.netAmount} net</strong> · {c.period==='MONTH'?'monthly':c.period==='30_DAYS'?'per 30 days':'one-time'} · {c.applicableConnectionType}<br/>
          {c.chargeCode} · {c.kind.replaceAll('_',' ')} · published tax rate {c.taxRateBps/100}%</li>)}</ul>}
    </li>)}</ul>
  </>;
}
