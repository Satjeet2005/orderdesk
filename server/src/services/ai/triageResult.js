import { parseInrBudget, resolveBudget } from '../../utils/inrAmount.js';
import { parseTimeline } from '../../utils/timelineParse.js';
import { quoteInMessage, sanitiseUntrusted, stripContactData } from './guards.js';
import { scoreLead } from './scoring.js';

// Turns a VALIDATED model answer into what we store. Pure. The model only proposes: a value is kept
// only when it comes with a quote that is really in the visitor's message (so injected "urgent,
// 5 crore" text that is not in the message gains nothing), the budget comes from our own parse, and
// the score is computed here from the kept fields.

const clean = (s, max) =>
  stripContactData(sanitiseUntrusted(String(s ?? ''), { maxLength: max }).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

const hasQuote = (quote, message) => Boolean(quote) && quoteInMessage(quote, message);

export function buildTriageResult({ out, verticalKeys, lead, business, now = new Date() }) {
  const message = lead.message ?? '';
  const ev = out.evidence;
  const form = lead.formAnswers ?? {};

  const intent = hasQuote(ev.intent, message) ? out.intent : 'other';

  // What the visitor picked in the form is not AI output, so it needs no quote.
  const formTimeline = form.timeline && form.timeline !== 'unknown' ? form.timeline : null;
  // Our own reading of the message wins over the model's label where it finds a bucket: a quote
  // that is really in the message does not prove the label fits it. The model's label is used only
  // when the parse finds nothing, and then only with its quote.
  const parsed = parseTimeline(message, lead.createdAt ?? now);
  const modelTimeline =
    hasQuote(ev.timeline, message) && !parsed.negated ? out.timeline : 'unknown';
  const timeline = formTimeline ?? (parsed.bucket !== 'unknown' ? parsed.bucket : modelTimeline);
  // Who decided the label: the visitor's form choice, our parse of the words, or the model's quote.
  const timelineSource = formTimeline
    ? 'form'
    : parsed.bucket !== 'unknown'
      ? 'rules'
      : modelTimeline !== 'unknown'
        ? 'model'
        : null;

  const quoteOk = hasQuote(ev.budget, message);
  const text = form.budget && parseInrBudget(form.budget) ? form.budget : quoteOk ? ev.budget : '';
  const budget = resolveBudget({
    text,
    modelMinPaise: quoteOk ? out.budgetMinPaise || null : null,
    modelMaxPaise: quoteOk ? out.budgetMaxPaise || null : null,
  });

  const locations = hasQuote(ev.location, message)
    ? out.locations.map((l) => clean(l, 60)).filter(Boolean)
    : [];

  const specificOk = hasQuote(ev.requirement, message);
  const extracted = {
    intent,
    timeline,
    budgetMinPaise: budget.minPaise,
    budgetMaxPaise: budget.maxPaise,
    locations,
    requirement: specificOk ? clean(out.requirement, 120) || null : null,
  };
  for (const key of verticalKeys) {
    let v = specificOk ? out[key] : null;
    if (typeof v === 'string') v = clean(v, 80) || null;
    if (v === 'none' || v === -1 || v === '') v = null;
    extracted[key] = v;
  }

  // The words each kept value rests on, shown next to it in the lead detail. Only quotes that are
  // really in the message, and only for values that were kept.
  const lowered = message.normalize('NFC').toLowerCase();
  const shown = (q) => (typeof q === 'string' && q ? clean(q, 160) : '');
  const evidence = {
    intent: intent !== 'other' ? shown(ev.intent) : '',
    timeline:
      timelineSource === 'rules'
        ? lowered.includes(parsed.quote)
          ? shown(parsed.quote)
          : ''
        : timelineSource === 'model'
          ? shown(ev.timeline)
          : '',
    budget: budget.minPaise || budget.maxPaise ? (quoteOk ? shown(ev.budget) : '') : '',
    location: locations.length ? shown(ev.location) : '',
    requirement: extracted.requirement ? shown(ev.requirement) : '',
  };

  const isSpam = out.isSpam === true;
  const { score, urgency, reasons } = scoreLead({
    extracted: Object.fromEntries(Object.entries(extracted).filter(([, v]) => v !== null)),
    contact: lead.contact,
    isSpam: isSpam || lead.isSpam === true,
    business,
  });

  return {
    language: out.language,
    extracted,
    evidence,
    timelineSource,
    score,
    urgency,
    reasons,
    summary: clean(out.summary, 240) || null,
    isSpam,
    spamReason: isSpam ? clean(out.spamReason, 100) || 'ai' : null,
    budgetSource: budget.source,
  };
}
