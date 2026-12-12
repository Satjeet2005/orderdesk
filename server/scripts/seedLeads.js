// Deterministic generator for the demo leads (about 1,500 over 90 days, three businesses).
//
// Same `now` + same tenants = byte-identical documents. Randomness comes ONLY from the seeded
// generator in seedRng.js (no Math.random, no crypto, no Date.now: time is the `now` argument).
//
// Design: FACTS first (area, budget, timeline...), then the message is filled from a template in
// seedLeadText.js, then the analysis (ai.*) is written from the SAME facts. So message and analysis
// always agree. The analysis is marked model 'seed': it is template text and a rule score, never
// a model's output.
//
// Seed score (documented, mirrors "AI extracts, code scores"):
//   base 30
//   + timeline: immediate 25, within_3_months 15, later 5, unknown 0
//   + budget stated 15
//   + specific location named 10
//   + asks for a call or a visit 10
//   hot >= 70, warm 40..69, cold < 40   (maximum possible: 90)
import { createRng, makeObjectId } from './seedRng.js';
import {
  CAMPAIGNS,
  COURSE_WORDS,
  FICTIONAL_PROJECTS,
  FOLLOW_UP_MESSAGES,
  FOLLOW_UP_SUMMARY_NOTE,
  MESSAGES,
  NAMES,
  NOTE_TEXTS,
  CALL_TEXTS,
  PLACE_NAMES,
  PROPERTY_WORDS,
  REASON_TEXTS,
  SECTOR_WORD,
  SPAM_MESSAGES,
  SUMMARY_PARTS,
  SUMMARY_TEMPLATES,
  TIMELINE_WORDS,
  TREATMENT_WORDS,
  UNIT_WORDS,
  WEEKDAY_WORDS,
} from './seedLeadText.js';

export const LEAD_SEED = 20260102;
export const SEED_MODEL = 'seed';
export const SEED_PROMPT_VERSION = 'seed-v1';
export const LEAD_DAYS = 90;
export const BUSINESS_SHARES = [0.6, 0.22, 0.18]; // Northstar, Brightsmile, Summit
export const SPAM_SHARE = 0.04;
export const LANGUAGE_SHARES = [
  ['hinglish', 0.45],
  ['en', 0.3],
  ['hi', 0.15],
  ['pa', 0.1],
];

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const PAISE_PER_RUPEE = 100;
const PAISE_PER_LAKH = 100_000 * PAISE_PER_RUPEE;

export function seedScore({ timeline, hasBudget, hasLocation, callback }) {
  const reasons = [REASON_TEXTS.base];
  let score = 30;
  const t = { immediate: 25, within_3_months: 15, later: 5 }[timeline] ?? 0;
  if (t) {
    score += t;
    reasons.push(REASON_TEXTS[timeline]);
  }
  if (hasBudget) {
    score += 15;
    reasons.push(REASON_TEXTS.budget);
  }
  if (hasLocation) {
    score += 10;
    reasons.push(REASON_TEXTS.location);
  }
  if (callback) {
    score += 10;
    reasons.push(REASON_TEXTS.callback);
  }
  const urgency = score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold';
  return { score, urgency, reasons };
}

export const splitCounts = (total, shares = BUSINESS_SHARES) => {
  const counts = shares.map((s) => Math.floor(total * s));
  counts[0] += total - counts.reduce((a, b) => a + b, 0);
  return counts;
};

const startOfUtcDay = (ms) => ms - (((ms % DAY) + DAY) % DAY);
const pad5 = (n) => String(n).padStart(5, '0');
const fill = (template, vars) =>
  template.replace(/\{(\w+)\}/g, (_, key) => {
    if (vars[key] === undefined) throw new Error(`seed template needs {${key}}`);
    return String(vars[key]);
  });

function shuffle(rng, items) {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function generateLeads({ now, tenants, total = 1500 }) {
  const rng = createRng(LEAD_SEED);
  const nowMs = now.getTime();
  const { agency, businesses, users } = tenants;
  const lognormal = (median, sigma) => Math.exp(rng.normal(Math.log(median), sigma));

  // ---- fictional phone numbers: +91 00000 xxxxx, unique, never the business display numbers --------
  const reserved = new Set(businesses.map((b) => b.whatsappDisplayNumber));
  const numbers = shuffle(
    rng,
    Array.from({ length: 100_000 }, (_, i) => i),
  )
    .map((n) => `+9100000${pad5(n)}`)
    .filter((n) => !reserved.has(n));
  let phoneCursor = 0;
  const nextPhone = () => numbers[phoneCursor++];

  // ---- specs: which business, when, spam or not, language -------------------------------------------
  const counts = splitCounts(total);
  const specs = [];
  businesses.forEach((business, bi) => {
    const list = [];
    for (let i = 0; i < counts[bi]; i++) {
      const day = Math.min(LEAD_DAYS - 1, Math.floor(LEAD_DAYS * rng.next() ** 1.15));
      const hour = rng.weighted(
        [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
        [2, 4, 6, 7, 7, 6, 5, 6, 7, 7, 6, 5, 4, 2],
      );
      let at = startOfUtcDay(nowMs) - day * DAY + hour * HOUR + rng.int(0, HOUR - 1);
      if (at > nowMs - MIN) at = nowMs - rng.int(MIN, 3 * HOUR);
      list.push({ bi, business, createdMs: at });
    }
    list.sort((a, b) => a.createdMs - b.createdMs);
    specs.push(...list);
  });
  const spamCount = Math.round(total * SPAM_SHARE);
  const spamIdx = new Set(
    shuffle(
      rng,
      specs.map((_, i) => i),
    ).slice(0, spamCount),
  );
  const nonSpam = specs.length - spamCount;
  const langPool = [];
  for (const [lang, share] of LANGUAGE_SHARES) {
    for (let i = 0; i < Math.round(nonSpam * share); i++) langPool.push(lang);
  }
  while (langPool.length < nonSpam) langPool.push('hinglish');
  const langs = shuffle(rng, langPool.slice(0, nonSpam));
  let langCursor = 0;
  specs.forEach((spec, i) => {
    spec.isSpam = spamIdx.has(i);
    spec.language = spec.isSpam ? undefined : langs[langCursor++];
  });

  // ---- people on each business ---------------------------------------------------------------------
  const staffOf = (business) => users.filter((u) => String(u.businessId) === String(business._id));
  const ownerOf = (business) => staffOf(business).find((u) => u.role === 'business_owner');

  const makeName = (lang) => {
    const useNative = (lang === 'hi' || lang === 'pa') && rng.chance(0.6);
    const set = useNative ? (lang === 'hi' ? NAMES.devanagari : NAMES.gurmukhi) : NAMES.latin;
    return { name: `${rng.pick(set.first)} ${rng.pick(set.last)}`, latin: !useNative };
  };

  const areaLabel = (area, lang) =>
    area.startsWith('Sector ')
      ? `${SECTOR_WORD[lang]} ${area.slice(7)}`
      : (PLACE_NAMES[area]?.[lang] ?? area);

  // ---- facts -> message + extracted ----------------------------------------------------------------
  function realEstateFacts(business, lang) {
    const intent = rng.chance(0.7) ? 'buy' : 'rent';
    const template = rng.pick(MESSAGES.real_estate[lang].filter((t) => t.intent === intent));
    const uses = new Set(template.uses);
    const ptype = uses.has('project')
      ? 'flat'
      : intent === 'rent'
        ? 'flat'
        : uses.has('bhk')
          ? rng.weighted(['flat', 'house'], [3, 1])
          : rng.weighted(['flat', 'house', 'plot', 'commercial'], [5, 2, 3, 1]);
    const bhk = rng.weighted([1, 2, 3, 4], [1, 4, 4, 1]);
    const area = rng.pick(business.serviceAreas);
    const timeline = rng.weighted(['immediate', 'within_3_months', 'later'], [25, 40, 20]);
    const project = rng.pick(FICTIONAL_PROJECTS);
    const vars = { project };
    const extracted = {
      intent,
      timeline: 'unknown',
      budgetMinPaise: null,
      budgetMaxPaise: null,
      locations: [],
    };
    if (uses.has('bhk')) vars.bhk = bhk;
    if (uses.has('ptype')) vars.ptype = PROPERTY_WORDS[ptype][lang];
    if (uses.has('area')) {
      vars.area = areaLabel(area, lang);
      extracted.locations = [area];
    }
    if (uses.has('timeline')) {
      vars.timeline = TIMELINE_WORDS[timeline][lang];
      extracted.timeline = timeline;
    }
    let budgetText = null;
    if (intent === 'rent' && uses.has('budget')) {
      const rupees = rng.int(8, 45) * 1000;
      vars.budget = `₹${rupees}`;
      extracted.budgetMaxPaise = rupees * PAISE_PER_RUPEE;
      budgetText = vars.budget;
    } else if (uses.has('budget') || uses.has('range')) {
      const [lo, hi] = {
        flat: [30, 140],
        house: [80, 300],
        plot: [25, 120],
        commercial: [40, 250],
      }[ptype];
      let lakh = Math.round(rng.int(lo, hi) / 5) * 5;
      if (lakh >= 100) lakh = Math.round(lakh / 10) * 10;
      const unit = UNIT_WORDS[lang];
      if (uses.has('range')) {
        const from = Math.max(5, Math.round((lakh - 10) / 5) * 5);
        vars.range = `${from}-${from + 10} ${unit.lakh}`;
        extracted.budgetMinPaise = from * PAISE_PER_LAKH;
        extracted.budgetMaxPaise = (from + 10) * PAISE_PER_LAKH;
        budgetText = `₹${from}-${from + 10} lakh`;
      } else {
        vars.budget = lakh >= 100 ? `${lakh / 100} ${unit.crore}` : `${lakh} ${unit.lakh}`;
        extracted.budgetMaxPaise = lakh * PAISE_PER_LAKH;
        budgetText = lakh >= 100 ? `₹${lakh / 100} crore` : `₹${lakh} lakh`;
      }
    }
    if (uses.has('ptype')) extracted.propertyType = ptype;
    if (uses.has('bhk')) extracted.bedrooms = bhk;
    const kind = uses.has('ptype') ? ptype : uses.has('project') ? 'flat' : 'flat';
    extracted.requirement = [uses.has('bhk') ? `${bhk} BHK` : null, SUMMARY_PARTS.property[kind]]
      .filter(Boolean)
      .join(' ');
    const what = `a ${extracted.requirement}`;
    const where = uses.has('area')
      ? fill(SUMMARY_PARTS.where, { area })
      : uses.has('project')
        ? fill(SUMMARY_PARTS.where, { area: project })
        : '';
    const budget = budgetText
      ? fill(intent === 'rent' ? SUMMARY_PARTS.budgetRent : SUMMARY_PARTS.budgetBuy, {
          budget: budgetText,
        })
      : '';
    const tl = SUMMARY_PARTS.timeline[extracted.timeline] ?? '';
    const summary = fill(SUMMARY_TEMPLATES.real_estate[intent], {
      what,
      where,
      budget,
      timeline: tl,
    });
    return { template, vars, extracted, summary, budgetText };
  }

  function clinicFacts(lang, createdMs) {
    const template = rng.pick(MESSAGES.clinic[lang]);
    const uses = new Set(template.uses);
    const treatment = rng.pick(Object.keys(TREATMENT_WORDS));
    const weekday = rng.int(1, 6);
    const vars = { treatment: TREATMENT_WORDS[treatment][lang] };
    const extracted = {
      intent: 'book',
      timeline: 'unknown',
      budgetMinPaise: null,
      budgetMaxPaise: null,
      locations: [],
      treatment,
      preferredDate: null,
      requirement: treatment,
    };
    if (uses.has('weekday')) {
      vars.weekday = WEEKDAY_WORDS[lang][weekday];
      extracted.timeline = 'immediate';
      const base = startOfUtcDay(createdMs);
      for (let k = 1; k <= 7; k++) {
        const d = new Date(base + k * DAY);
        if (d.getUTCDay() === weekday) {
          extracted.preferredDate = d.toISOString().slice(0, 10);
          break;
        }
      }
    }
    const summary = fill(SUMMARY_TEMPLATES.clinic, {
      treatment: TREATMENT_WORDS[treatment].en,
      weekday: uses.has('weekday')
        ? fill(SUMMARY_PARTS.weekday, { weekday: WEEKDAY_WORDS.en[weekday] })
        : '',
    });
    return { template, vars, extracted, summary, budgetText: null };
  }

  function coachingFacts(lang) {
    const template = rng.pick(MESSAGES.coaching[lang]);
    const uses = new Set(template.uses);
    const course = rng.pick(Object.keys(COURSE_WORDS));
    const klass = rng.int(9, 12);
    const vars = { course: COURSE_WORDS[course][lang] };
    const extracted = {
      intent: 'enquire',
      timeline: 'unknown',
      budgetMinPaise: null,
      budgetMaxPaise: null,
      locations: [],
      course,
      requirement: course,
    };
    if (uses.has('class')) {
      vars.class = klass;
      extracted.studentClass = klass;
    }
    const summary = fill(SUMMARY_TEMPLATES.coaching, {
      course: COURSE_WORDS[course].en,
      class: uses.has('class') ? klass : 'school',
    });
    return { template, vars, extracted, summary, budgetText: null };
  }

  // ---- timing ---------------------------------------------------------------------------------------
  // Median first response is tens of minutes; a long tail of slow replies and a few never answered.
  const responseDelayMs = () => {
    const roll = rng.next();
    const minutes =
      roll < 0.55 ? lognormal(18, 0.8) : roll < 0.85 ? lognormal(180, 0.6) : lognormal(1560, 0.7);
    return Math.min(minutes, 14 * 24 * 60) * MIN;
  };
  const stageGapMs = (median) => Math.min(lognormal(median, 0.7), 20) * DAY;

  const STAGES = {
    contacted: { qualified: 0.55, lost: 0.15, stay: 0.3, gap: 1.5 },
    qualified: { visit: 0.5, negotiation: 0.1, lost: 0.15, stay: 0.25, gap: 3 },
    visit: { negotiation: 0.45, won: 0.1, lost: 0.15, stay: 0.3, gap: 2 },
    negotiation: { won: 0.45, lost: 0.2, stay: 0.35, gap: 5 },
  };
  const wonValue = (vertical) => {
    const rupees =
      vertical === 'real_estate'
        ? rng.int(2, 6) * 50_000
        : vertical === 'clinic'
          ? rng.int(4, 120) * 500
          : rng.int(30, 180) * 500;
    return rupees * PAISE_PER_RUPEE;
  };
  const lostReason = () =>
    rng.weighted(
      ['not_interested', 'budget', 'bought_elsewhere', 'unreachable', 'other'],
      [30, 25, 20, 15, 10],
    );

  // ---- build documents -------------------------------------------------------------------------------
  const docs = [];
  const byPhone = new Map(); // phone -> [{ id, createdMs, businessId }]
  const byBusiness = new Map(businesses.map((b) => [String(b._id), []]));
  let seq = 0;

  for (const spec of specs) {
    seq += 1;
    const { business, createdMs } = spec;
    const created = new Date(createdMs);
    const vertical = business.vertical;
    const team = staffOf(business);
    const owner = ownerOf(business);
    const _id = makeObjectId(rng);

    const doc = {
      _id,
      agencyId: agency._id,
      businessId: business._id,
      createdAt: created,
      status: 'new',
      version: 0,
      statusHistory: [{ status: 'new', at: created, by: null }],
      notes: [],
      tags: [],
      activity: [],
      assignedTo: null,
      firstResponseAt: null,
      nextFollowUpAt: null,
      isSpam: false,
      duplicateOf: null,
    };

    // source and attribution
    const source = rng.weighted(
      ['web_form', 'meta_ads_sim', 'manual', 'csv_import'],
      [55, 25, 12, 8],
    );
    doc.source = spec.isSpam ? 'web_form' : source;
    if (doc.source === 'meta_ads_sim') doc.externalId = `leadgen_seed_${seq}`;
    if (doc.source === 'csv_import') doc.externalId = `seed-csv-${seq}`;
    if (doc.source === 'web_form') {
      doc.consent = { given: true, at: created, textVersion: 1 };
      const sourceName = rng.weighted(
        ['google', 'facebook', 'instagram', 'direct'],
        [40, 30, 15, 15],
      );
      doc.attribution = { pageUrl: `${business.website}/contact` };
      if (sourceName !== 'direct') {
        doc.attribution.utmSource = sourceName;
        doc.attribution.utmMedium = sourceName === 'google' ? 'cpc' : 'paid_social';
        doc.attribution.utmCampaign = rng.pick(CAMPAIGNS[vertical]);
        doc.attribution.referrerHost =
          sourceName === 'google' ? 'www.google.com' : 'l.facebook.com';
      }
    } else if (doc.source === 'meta_ads_sim') {
      doc.attribution = {
        utmSource: 'facebook',
        utmMedium: 'paid_social',
        utmCampaign: rng.pick(CAMPAIGNS[vertical]),
      };
    }

    // ---- spam: kept but hidden, never analysed ----
    if (spec.isSpam) {
      const [text, reason] = rng.pick(SPAM_MESSAGES);
      doc.contact = {
        name: `${rng.pick(NAMES.latin.first)} ${rng.pick(NAMES.latin.last)}`,
        phone: nextPhone(),
        isDemo: true,
      };
      doc.message = text;
      doc.isSpam = true;
      doc.spamReason = reason;
      doc.ai = {
        status: 'skipped',
        isSpam: true,
        spamReason: reason,
        model: SEED_MODEL,
        promptVersion: SEED_PROMPT_VERSION,
        at: created,
      };
      doc.updatedAt = created;
      docs.push(doc);
      continue;
    }

    // ---- duplicates: same phone as an earlier lead of this business within 30 days ----
    const earlier = byBusiness.get(String(business._id));
    let original = null;
    if (rng.chance(0.03)) {
      const candidates = earlier.filter(
        (e) =>
          !e.isDuplicate && createdMs - e.createdMs > HOUR && createdMs - e.createdMs < 29 * DAY,
      );
      if (candidates.length > 0) original = rng.pick(candidates);
    }

    const lang = original ? original.language : spec.language;
    doc.language = lang;
    let facts;
    if (original) {
      doc.contact = { name: original.name, phone: original.phone, isDemo: true };
      doc.message = rng.pick(FOLLOW_UP_MESSAGES[lang]);
      facts = {
        extracted: {
          intent: 'enquire',
          timeline: 'unknown',
          budgetMinPaise: null,
          budgetMaxPaise: null,
          locations: [],
          requirement: 'follow-up',
        },
        summary: SUMMARY_TEMPLATES.followUp,
        budgetText: null,
        template: { callback: true },
      };
      const prior = (byPhone.get(original.phone) ?? []).filter(
        (e) => createdMs - e.createdMs < 30 * DAY,
      );
      doc.duplicateOf = prior.at(-1).id;
    } else {
      const { name, latin } = makeName(lang);
      doc.contact = { name, phone: nextPhone(), isDemo: true };
      if (latin && rng.chance(0.25)) {
        doc.contact.email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}${seq}@mail.example`;
      }
      facts =
        vertical === 'real_estate'
          ? realEstateFacts(business, lang)
          : vertical === 'clinic'
            ? clinicFacts(lang, createdMs)
            : coachingFacts(lang);
      doc.message = fill(facts.template.text, facts.vars);
      if (
        doc.source === 'web_form' &&
        (facts.budgetText || facts.extracted.timeline !== 'unknown')
      ) {
        doc.formAnswers = {};
        if (facts.budgetText) doc.formAnswers.budget = facts.budgetText.slice(0, 40);
        if (facts.extracted.timeline !== 'unknown')
          doc.formAnswers.timeline = facts.extracted.timeline;
      }
    }

    const { score, urgency, reasons } = seedScore({
      timeline: facts.extracted.timeline,
      hasBudget: facts.extracted.budgetMaxPaise != null,
      hasLocation: facts.extracted.locations.length > 0,
      callback: facts.template.callback,
    });
    if (original) reasons.push(FOLLOW_UP_SUMMARY_NOTE);
    doc.ai = {
      status: 'done',
      extracted: facts.extracted,
      urgency,
      score,
      reasons,
      summary: facts.summary,
      isSpam: false,
      model: SEED_MODEL,
      promptVersion: SEED_PROMPT_VERSION,
      at: new Date(createdMs + rng.int(4, 40) * 1000),
    };

    // ---- assignment ----
    if (rng.chance(0.7)) {
      const assignee =
        team.length > 1 && rng.chance(0.7) ? team.find((u) => u.role === 'business_staff') : owner;
      doc.assignedTo = assignee._id;
      const at = Math.min(nowMs, createdMs + rng.int(1, 20) * MIN);
      doc.activity.push({ type: 'assigned', at: new Date(at), by: owner._id });
    }
    const actor = () => doc.assignedTo ?? rng.pick(team)._id;

    // ---- lifecycle ----
    const age = nowMs - createdMs;
    const events = [createdMs];
    let awaiting = (age < 4 * HOUR && rng.chance(0.7)) || (age > 2 * DAY && rng.chance(0.015));
    let responseMs = null;
    const move = (status, at, extra = {}) => {
      doc.statusHistory.push({
        status,
        at: new Date(at),
        by: extra.by ?? actor(),
        ...extra.fields,
      });
      doc.status = status;
      doc.version += 1;
      events.push(at);
    };

    if (!awaiting && age > 3 * DAY && rng.chance(0.02)) {
      // closed without ever answering
      const at = createdMs + rng.int(1, 7) * DAY;
      if (at <= nowMs) {
        move('lost', at, { fields: { lostReason: rng.pick(['unreachable', 'not_interested']) } });
        awaiting = true;
      }
    }
    if (!awaiting) {
      responseMs = createdMs + responseDelayMs();
      if (responseMs > nowMs) {
        responseMs = null;
      } else {
        const callFirst = rng.chance(0.5);
        let movedAt = responseMs;
        if (callFirst) {
          doc.notes.push({
            _id: makeObjectId(rng),
            type: 'call',
            text: rng.pick(CALL_TEXTS),
            by: actor(),
            at: new Date(responseMs),
          });
          events.push(responseMs);
          movedAt = responseMs + rng.int(1, 45) * MIN;
        }
        if (movedAt <= nowMs) {
          move('contacted', movedAt);
          let t = movedAt;
          for (;;) {
            const stage = STAGES[doc.status];
            if (!stage) break;
            const outcome = rng.weighted(
              Object.keys(stage).filter((k) => k !== 'gap'),
              Object.entries(stage)
                .filter(([k]) => k !== 'gap')
                .map(([, w]) => w),
            );
            if (outcome === 'stay') break;
            t += stageGapMs(stage.gap);
            if (t > nowMs) break;
            if (outcome === 'lost') move('lost', t, { fields: { lostReason: lostReason() } });
            else if (outcome === 'won') {
              const value = wonValue(vertical);
              move('won', t, { fields: { wonValuePaise: value } });
              doc.wonValuePaise = value;
            } else move(outcome, t);
          }
          if (doc.status === 'lost' && nowMs - t > 3 * DAY && rng.chance(0.05)) {
            const at = t + rng.int(1, 3) * DAY;
            if (at <= nowMs) move('contacted', at, { by: owner._id });
          }
        }
      }
    }

    // ---- notes and call logs (after the first response) ----
    if (responseMs !== null) {
      const lastEvent = Math.max(...events);
      const end = Math.min(nowMs, lastEvent + DAY);
      const extra =
        rng.int(0, 2) + (['qualified', 'visit', 'negotiation', 'won'].includes(doc.status) ? 1 : 0);
      for (let i = 0; i < extra && end > responseMs + MIN; i++) {
        const at = rng.int(responseMs + MIN, end);
        const isCall = rng.chance(0.4);
        doc.notes.push({
          _id: makeObjectId(rng),
          type: isCall ? 'call' : 'note',
          text: rng.pick(isCall ? CALL_TEXTS : NOTE_TEXTS),
          by: actor(),
          at: new Date(at),
        });
        events.push(at);
      }
      doc.notes.sort((a, b) => a.at - b.at);
    }

    // ---- first response: earliest call log, or the first move out of new that is not "lost" ----
    const calls = doc.notes.filter((n) => n.type === 'call').map((n) => n.at.getTime());
    const firstMove = doc.statusHistory[1];
    const candidates = [...calls];
    if (firstMove && firstMove.status !== 'lost') candidates.push(firstMove.at.getTime());
    if (candidates.length > 0) doc.firstResponseAt = new Date(Math.min(...candidates));

    // ---- follow-ups on open leads ----
    if (
      ['contacted', 'qualified', 'visit', 'negotiation'].includes(doc.status) &&
      rng.chance(0.5)
    ) {
      const last = Math.max(...events);
      const due = rng.chance(0.35);
      const dueMs = due ? nowMs - rng.int(HOUR, 3 * DAY) : nowMs + rng.int(2 * HOUR, 7 * DAY);
      const setMs = due ? last + rng.int(0, Math.max(0, dueMs - last - MIN)) : rng.int(last, nowMs);
      if (dueMs > last + MIN && setMs <= nowMs && setMs < dueMs) {
        doc.nextFollowUpAt = new Date(dueMs);
        doc.activity.push({ type: 'follow_up_set', at: new Date(setMs), by: actor() });
        events.push(setMs);
      }
    }
    doc.activity.sort((a, b) => a.at - b.at);
    doc.updatedAt = new Date(Math.max(...events));

    docs.push(doc);
    const entry = {
      id: _id,
      createdMs,
      language: lang,
      name: doc.contact.name,
      phone: doc.contact.phone,
      isDuplicate: Boolean(original),
    };
    earlier.push(entry);
    byPhone.set(doc.contact.phone, [...(byPhone.get(doc.contact.phone) ?? []), entry]);
  }

  return docs;
}
