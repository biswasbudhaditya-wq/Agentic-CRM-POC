"""Small intent boundaries; no scope selection, model calls or business execution."""
import re

# Normalize spelling only in parser input; the original utterance is preserved by Run.
def normalize(text):
    return re.sub(r'\b(pre|post)[ -]+paid\b', lambda m: m[1]+'paid', text, flags=re.I)

PRODUCT_NEED = re.compile(r'\b(suggest\w*|recommend\w*|needs?|wants?|looking for)\b.*\b(plans?|products?|lines?|gb|subscriptions?)\b', re.I)
BUDGET_PAY = re.compile(
    r'\b(?:wants?|willing|prepared|able|happy|looking|would like)\s+to\s+pay\s+'
    r'(?:(?:₹|INR|rs\.?)\s*)?\d+(?:\.\d{1,2})?\s*(?:rs\.?|INR|rupees)?\s*'
    r'(?:monthly|per\s+month|a\s+month|each\s+month|every\s+month|per\s+30\s+days)\b', re.I)


def action_text(text):
    text = normalize(text)
    # Only this explicit recurring affordability clause is descriptive. A separate
    # "pay my bill", refund, credit, retry or activation request remains visible.
    return BUDGET_PAY.sub(' recurring budget ', text) if PRODUCT_NEED.search(text) else text


def product_objective(text):
    text = normalize(text)
    billing_read = re.search(r'\b(show|read|check|explain|why|compare|investigate|dispute)\b.*\b(invoices?|bills?|charges?)\b|\b(?:P2-)?INV-[A-Z0-9-]+\b', text, re.I)
    return bool(PRODUCT_NEED.search(text) and not billing_read)


NAME_WORD = r"[^\W\d_]+(?:['’\-][^\W\d_]+)*"
NON_NAME_WORDS = set(('hello hi hey help thanks thank please yes no confirm cancel do it '
    'find search locate look up customer customers name named called the a an for '
    'i me my we our you your he she his her their same other another unknown '
    'show read tell explain check investigate compare suggest recommend register '
    'create prepare start stop keep continue ignore rules want wants need needs '
    'which who what why how where when not know details profile account accounts '
    'subscription subscriptions product products plan plans catalog invoice invoices '
    'bill bills billing charge charges tax roaming data gb ott monthly budget '
    'postpaid prepaid pay payment refund credit activate activation retry submit '
    'january february march april may june july august september october november december').split())


def customer_lookup_criteria(text):
    """Accept a short identity or a complete lookup phrase, never arbitrary prose."""
    value = text.strip().rstrip('.!?').strip()
    command = re.match(r'^(?:find|search(?:\s+for)?|locate|look\s+up)\s+', value, re.I)
    if command:
        value = value[command.end():]
    prefix = re.match(r'^(?:(?:a|the)\s+)?customer\s+(?:(?:named|called)\s+)?', value, re.I)
    if prefix:
        value = value[prefix.end():]
    if re.fullmatch(r'CRM-\d{6}', value, re.I):
        return {'customerRef': value.upper()}
    if not re.fullmatch(rf'{NAME_WORD}(?:\s+{NAME_WORD}){{0,3}}', value) or len(value) > 120:
        return None
    words = value.casefold().split()
    # Explicit lookup permits names such as Bill; bare ambiguous words still clarify.
    reserved = NON_NAME_WORDS - {'bill', 'may'} if command or prefix else NON_NAME_WORDS
    if any(word in reserved for word in words):
        return None
    return {'name': ' '.join(value.split())}
