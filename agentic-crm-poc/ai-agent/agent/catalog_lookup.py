"""Deterministic catalog intent/selection. Definitions only; no eligibility or writes."""
import re

REFERENCE = re.compile(r'\b(?:(?:POST|PRE|FAMILY|FAM|MOB|OTT|ROAM)-[A-Z0-9]+(?:-[A-Z0-9]+)*|F\d+-[PM]|DATA\d+)\b', re.I)
PERSONAL = re.compile(r'\b(?:customers?|accounts?|invoices?|bills?|orders?|subscriptions?|eligible|eligibility|qualif\w*|afford\w*|suitable|suggest\w*|recommend\w*|needs?|wants?|my|his|her|their)\b|\b(?:CRM|BA|PRD)-\d+\b', re.I)
STOP = set('show me tell explain describe find search look up give what which is are the a an of for about details detail information info product products plan plans catalog catalogue offering offerings please compare versus vs and with benefits benefit price prices pricing cost costs tax including all list browse available published active'.split())


def normalized(value):
    return ' '.join(re.findall(r'[^\W_]+', value.casefold()))


def catalog_references(text):
    # Normalize spelling, never replace user input or infer a price/benefit.
    value=re.sub(r'\bfamily[\s-]*(\d+)\b',lambda m:'FAMILY-'+m[1],text,flags=re.I)
    value=re.sub(r'\b(postpaid|prepaid|post|pre)[\s-]+(?:plan\s+)?(\d+)\b',lambda m:('POST' if m[1].lower().startswith('post') else 'PRE')+'-'+m[2],value,flags=re.I)
    return list(dict.fromkeys(m[0].upper() for m in REFERENCE.finditer(value)))


def catalog_request(text):
    if PERSONAL.search(text):return False
    if catalog_references(text):return True
    if re.search(r'\b(?:other|another|alternative|same|this|that)\s+(?:product|plan)\b',text,re.I):return False
    if re.search(r'\b(?:catalog(?:ue)?|offerings?)\b',text,re.I):return True
    subject=re.search(r'\b(?:products?|plans?|family|OTT)\b',text,re.I)
    reading=re.search(r'\b(?:show|tell|explain|describe|find|search|list|browse|details?|information|compare|price|cost|what)\b',text,re.I)
    return bool(subject and (reading or re.match(r'^\s*(?:products?|plans?|family)\b',text,re.I)))


def catalog_terms(text):
    return [word for word in normalized(text).split() if word not in STOP]


def catalog_match(item, refs, terms):
    ref=item['offeringRef'].upper()
    group=item['characteristics'].get('familyGroupRef')
    families={r for r in refs if r.startswith('FAMILY-')}
    # A member/primary definition needs its group context, read from Core metadata.
    families.update('FAMILY-'+m[1] for r in refs if (m:=re.fullmatch(r'F(\d+)-[PM]',r)))
    if refs:return ref in refs or ref in families or group in families
    name=set(normalized(item.get('name','')+' '+ref).split())
    return all(term in name for term in terms)
