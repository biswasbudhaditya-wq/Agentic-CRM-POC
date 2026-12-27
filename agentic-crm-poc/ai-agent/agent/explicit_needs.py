"""Versioned non-inference fallback: retain only unambiguous spoken fields for review.
No matching, qualification, arithmetic, identity selection or trusted action.
"""
import re
from decimal import Decimal
from .contextual_intent import normalize
VERSION='P3-NEEDS-EXPLICIT-FALLBACK-2'

def explicit_needs(text):
 text=normalize(text)
 types=[name for name in ['POSTPAID','PREPAID'] if re.search(r'\b'+name+r'\b',text,re.I)]
 needs={'connectionType':types[0] if len(types)==1 else 'UNKNOWN','budget':None,'lines':[],
        'allowSharedData':None,'guaranteedLineQuotaRequired':None}
 counts=re.findall(r'\b(one|two|three|four|[1-4])\s+(?:postpaid\s+|prepaid\s+)?lines?\b',text,re.I)
 count=({'one':1,'two':2,'three':3,'four':4}.get(counts[0].lower()) or int(counts[0]) if counts else 1 if re.search(r'\b(?:a\s+)?(?:postpaid\s+|prepaid\s+)?line\b',text,re.I) else 0)
 values=re.findall(r'(?<![\d.-])(\d{1,4}(?:\.0{1,2})?)\s*GB\b',text,re.I)
 if count==1 and len(values)==1 and Decimal(values[0])<=1000:
  line={'lineKey':'L1','dataGb':{'value':int(Decimal(values[0])),'hard':True}}
  tiers=[t for t in ['BASIC','PREMIUM'] if re.search(r'\b'+t+r'\s+OTT\b',text,re.I)]
  if len(tiers)==1:line['ott']={'value':tiers[0],'hard':True}
  needs['lines']=[line]
 amounts=[]
 for match in re.finditer(r'\b(?:budget(?:\s+(?:is|of))?|(?:wants?|willing)\s+to\s+pay)\s*(?:(?:within|up\s+to|not\s+more\s+than|no\s+more\s+than|at\s+most)\s+)?(?:(?:INR|rs\.?|₹)\s*)?(\d+(?:\.\d{1,2})?)(?!\d|[.,]\d)\b',text,re.I):
  # A range is not one unambiguous ceiling; malformed precision is not rounded.
  if re.match(r'\s*(?:to\b|[-–])\s*\d',text[match.end():],re.I):return needs
  amounts.append(match[1])
 recurring=bool(re.search(r'\b(monthly|recurring|per month|each month|every month|per 30 days)\b',text,re.I))
 first=bool(re.search(r'\b(first[ -](?:bill|period)|upfront|total today)\b',text,re.I))
 if len(set(amounts))==1 and not re.search(r'\b(?:USD|EUR|GBP|dollars?|excluding tax|before tax)\b|[$€£]',text,re.I):
  needs['budget']={'amount':f'{Decimal(amounts[0]):.2f}','basis':'RECURRING' if recurring and not first else 'FIRST_PERIOD' if first and not recurring else None,'hard':True}
 return needs
