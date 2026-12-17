// Explicit public shapes. Built field by field (never by spreading a document), so a field added
// to a model later is NOT exposed until someone decides it should be.

export const toUserDto = (user) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role,
  agencyId: String(user.agencyId),
  businessId: user.businessId ? String(user.businessId) : null,
  isActive: user.isActive,
  mustChangePassword: user.mustChangePassword,
  isDemoAccount: user.isDemoAccount,
  createdAt: user.createdAt,
});

// Short shape for lists.
export const toBusinessSummaryDto = (b) => ({
  id: String(b._id),
  name: b.name,
  vertical: b.vertical,
  city: b.city ?? null,
  serviceAreas: b.serviceAreas ?? [],
  isArchived: b.isArchived,
  createdAt: b.createdAt,
});

// Full shape. `canConfigure` (owner/admin) adds the webhook verify token; staff never see it.
// The encrypted webhook secret (meta.secretEnc) is not part of any response, ever.
export const toBusinessDto = (b, { canConfigure }) => ({
  ...toBusinessSummaryDto(b),
  agencyId: String(b.agencyId),
  website: b.website ?? null,
  tone: b.tone,
  knowledge: b.knowledge ?? null,
  whatsappDisplayNumber: b.whatsappDisplayNumber ?? null,
  form: {
    publicKey: b.form.publicKey,
    askBudget: b.form.askBudget,
    askTimeline: b.form.askTimeline,
    consentText: b.form.consentText ?? null,
    consentVersion: b.form.consentVersion,
    isEnabled: b.form.isEnabled,
  },
  ...(canConfigure && {
    meta: { verifyToken: b.meta.verifyToken, secretRotatedAt: b.meta.secretRotatedAt ?? null },
  }),
  updatedAt: b.updatedAt,
});

// ---- leads ------------------------------------------------------------------------------------
const idOrNull = (v) => (v ? String(v) : null);
const PREVIEW_CHARS = 160;

// Seeded demo leads carry ai.model === 'seed'; the UI uses it so seeded data is never presented
// as model output. Live leads simply have no analysis yet.
const toAiBaseDto = (ai) => ({
  status: ai?.status ?? 'pending',
  urgency: ai?.urgency ?? null,
  score: ai?.score ?? null,
  model: ai?.model ?? null,
});

const paiseOrNull = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
const FACT_TEXT_CHARS = 60;
const factText = (v) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, FACT_TEXT_CHARS) : null;

// The few extracted values the inbox row shows on one line: budget, the first place, the
// requirement ("3 BHK Flat"). Values only: no evidence quotes, no summary, no other field of
// ai.extracted. Null when nothing usable was extracted (or the analysis is not done).
export const toLeadFactsDto = (ai) => {
  if (ai?.status !== 'done' || !ai.extracted || typeof ai.extracted !== 'object') return null;
  const x = ai.extracted;
  const facts = {
    budgetMinPaise: paiseOrNull(x.budgetMinPaise),
    budgetMaxPaise: paiseOrNull(x.budgetMaxPaise),
    location: factText(Array.isArray(x.locations) ? x.locations.find((l) => factText(l)) : null),
    requirement: factText(x.requirement),
  };
  return Object.values(facts).some((v) => v !== null) ? facts : null;
};

// List rows carry no summary text: the summary is for the lead detail.
const toAiListDto = (ai) => ({ ...toAiBaseDto(ai), facts: toLeadFactsDto(ai) });

const toContactDto = (c) => ({
  name: c.name,
  phone: c.phone ?? null,
  phoneRaw: c.phoneRaw ?? null,
  email: c.email ?? null,
  isDemo: Boolean(c.isDemo),
});

// List row: no full message, no notes, no history.
export const toLeadSummaryDto = (lead) => ({
  id: String(lead._id),
  businessId: String(lead.businessId),
  source: lead.source,
  manualChannel: lead.manualChannel ?? null,
  status: lead.status,
  version: lead.version,
  contact: toContactDto(lead.contact),
  messagePreview: (lead.message ?? '').slice(0, PREVIEW_CHARS),
  language: lead.language ?? null,
  ai: toAiListDto(lead.ai),
  isSpam: lead.isSpam,
  spamReason: lead.spamReason ?? null,
  duplicateOf: idOrNull(lead.duplicateOf),
  assignedTo: idOrNull(lead.assignedTo),
  firstResponseAt: lead.firstResponseAt ?? null,
  nextFollowUpAt: lead.nextFollowUpAt ?? null,
  tags: lead.tags ?? [],
  campaign: lead.attribution?.utmCampaign ?? null,
  createdAt: lead.createdAt,
});

const NOTE_DELETE_WINDOW_MS = 10 * 60 * 1000;
export { NOTE_DELETE_WINDOW_MS };

// Detail: everything a person working the lead needs. `people` maps user ids to names so the
// timeline can show who did what without extra calls.
export const toLeadDto = (lead, { user, people = {}, now = new Date() }) => ({
  ...toLeadSummaryDto(lead),
  message: lead.message ?? '',
  attribution: lead.attribution ?? null,
  formAnswers: lead.formAnswers ?? null,
  consent: lead.consent
    ? {
        given: lead.consent.given,
        at: lead.consent.at ?? null,
        textVersion: lead.consent.textVersion,
      }
    : null,
  ai: {
    ...toAiBaseDto(lead.ai),
    summary: lead.ai?.summary ?? null,
    extracted: lead.ai?.extracted ?? null,
    evidence: lead.ai?.evidence ?? null,
    timelineSource: lead.ai?.timelineSource ?? null,
    reasons: lead.ai?.reasons ?? [],
    isSpam: lead.ai?.isSpam ?? null,
    spamReason: lead.ai?.spamReason ?? null,
    error: lead.ai?.error ?? null,
  },
  wonValuePaise: lead.wonValuePaise ?? null,
  updatedAt: lead.updatedAt,
  statusHistory: (lead.statusHistory ?? []).map((h) => ({
    status: h.status,
    at: h.at,
    by: idOrNull(h.by),
    lostReason: h.lostReason ?? null,
    wonValuePaise: h.wonValuePaise ?? null,
  })),
  notes: (lead.notes ?? []).map((n) => ({
    id: String(n._id),
    type: n.type,
    text: n.text,
    by: String(n.by),
    at: n.at,
    // Author only, within 10 minutes (PRD 9.5).
    canDelete:
      String(n.by) === String(user._id ?? user.id) &&
      now.getTime() - new Date(n.at).getTime() <= NOTE_DELETE_WINDOW_MS,
  })),
  activity: (lead.activity ?? []).map((a) => ({ type: a.type, at: a.at, by: idOrNull(a.by) })),
  people,
});
