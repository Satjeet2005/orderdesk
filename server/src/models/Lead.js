import mongoose from 'mongoose';

export const LEAD_SOURCES = ['web_form', 'meta_ads_sim', 'csv_import', 'manual', 'voice_note'];
export const LEAD_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'visit',
  'negotiation',
  'won',
  'lost',
];
export const LANGUAGES = ['en', 'hi', 'hinglish', 'pa', 'other'];
export const AI_STATUSES = ['pending', 'done', 'failed', 'skipped'];
export const URGENCIES = ['hot', 'warm', 'cold'];
export const LOST_REASONS = [
  'not_interested',
  'budget',
  'bought_elsewhere',
  'unreachable',
  'spam',
  'other',
];
export const NOTE_TYPES = ['note', 'call'];
export const ACTIVITY_TYPES = [
  'spam_flagged',
  'spam_cleared',
  'assigned',
  'unassigned',
  'follow_up_set',
  'follow_up_cleared',
  'note_deleted',
];

export const TIMELINES = ['immediate', 'within_3_months', 'later', 'unknown'];
// How a MANUAL lead reached the business (source stays 'manual'). Unset for every other source.
export const MANUAL_CHANNELS = ['phone', 'walk_in', 'whatsapp', 'other'];

// Sane ceiling for a won deal: 100 crore rupees, in paise.
export const MAX_WON_VALUE_PAISE = 100 * 10_000_000 * 100;

export const MAX_NOTES = 200;
export const MAX_NOTE_TEXT = 1000;
export const MAX_TAGS = 10;
export const MAX_ACTIVITY = 200;
export const MAX_MESSAGE = 2000;

// Fictional numbers: +91 00000 xxxxx. Indian numbers cannot start with 0 after the country code,
// so nothing in this block can ever be dialled or reached on WhatsApp. Seeded leads use it and
// are flagged contact.isDemo; real leads can never be in it (checked below).
export const DEMO_PHONE_PATTERN = /^\+9100000\d{5}$/;
export const E164 = /^\+[1-9]\d{6,14}$/;

const { ObjectId } = mongoose.Schema.Types;

const attributionSchema = new mongoose.Schema(
  {
    pageUrl: { type: String, maxlength: 500 },
    utmSource: { type: String, maxlength: 100 },
    utmMedium: { type: String, maxlength: 100 },
    utmCampaign: { type: String, maxlength: 100 },
    // The ad (for Meta Lead Ads: the ad name). Standard UTM name for it.
    utmContent: { type: String, maxlength: 100 },
    referrerHost: { type: String, maxlength: 100 },
  },
  { _id: false },
);

const noteSchema = new mongoose.Schema({
  type: { type: String, enum: NOTE_TYPES, required: true },
  text: { type: String, required: true, trim: true, minlength: 1, maxlength: MAX_NOTE_TEXT },
  by: { type: ObjectId, ref: 'User', required: true },
  at: { type: Date, required: true },
});

const historySchema = new mongoose.Schema(
  {
    status: { type: String, enum: LEAD_STATUSES, required: true },
    at: { type: Date, required: true },
    // null = the system or a public visitor created the lead
    by: { type: ObjectId, ref: 'User', default: null },
    lostReason: { type: String, enum: LOST_REASONS },
    wonValuePaise: { type: Number, min: 0, validate: Number.isInteger },
  },
  { _id: false },
);

// Non-status events (spam flag, assignment, follow-up). Capped with $slice on every push.
const activitySchema = new mongoose.Schema(
  {
    type: { type: String, enum: ACTIVITY_TYPES, required: true },
    at: { type: Date, required: true },
    by: { type: ObjectId, ref: 'User', default: null },
  },
  { _id: false },
);

const leadSchema = new mongoose.Schema(
  {
    agencyId: { type: ObjectId, ref: 'Agency', required: true },
    businessId: { type: ObjectId, ref: 'Business', required: true },
    source: { type: String, enum: LEAD_SOURCES, required: true },
    manualChannel: { type: String, enum: MANUAL_CHANNELS },
    // Dedupe key per source. Must stay UNSET (never null) when absent: the unique index below
    // is partial on "externalId exists".
    externalId: { type: String, maxlength: 128 },
    attribution: { type: attributionSchema, default: undefined },
    contact: {
      name: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
      phone: { type: String, match: E164 },
      // What the visitor typed when it could not be turned into a valid number (kept for humans).
      phoneRaw: { type: String, trim: true, maxlength: 30 },
      email: { type: String, lowercase: true, trim: true, maxlength: 254 },
      // True only for seeded demo leads: the number is fictional and must never be dialled.
      isDemo: { type: Boolean, default: false },
    },
    message: { type: String, default: '', maxlength: MAX_MESSAGE },
    // What the visitor chose on the public form (only when the business asks). Not AI output.
    formAnswers: {
      type: new mongoose.Schema(
        {
          budget: { type: String, trim: true, maxlength: 40 },
          timeline: { type: String, enum: TIMELINES },
        },
        { _id: false },
      ),
      default: undefined,
    },
    language: { type: String, enum: LANGUAGES },
    consent: {
      given: { type: Boolean },
      at: Date,
      textVersion: { type: Number, min: 1 },
    },
    ai: {
      status: { type: String, enum: AI_STATUSES, default: 'pending' },
      extracted: { type: mongoose.Schema.Types.Mixed },
      // The visitor's own words each extracted value rests on (only real quotes, only kept values).
      evidence: { type: mongoose.Schema.Types.Mixed },
      // 'form' | 'rules' | 'model': who decided extracted.timeline.
      timelineSource: { type: String, enum: ['form', 'rules', 'model'] },
      urgency: { type: String, enum: URGENCIES },
      score: { type: Number, min: 0, max: 100 },
      reasons: { type: [String], default: undefined },
      summary: { type: String, maxlength: 240 },
      isSpam: Boolean,
      spamReason: String,
      // 'seed' for demo data: never produced by a model.
      model: String,
      promptVersion: String,
      at: Date,
      error: String,
    },
    status: { type: String, enum: LEAD_STATUSES, default: 'new' },
    statusHistory: { type: [historySchema], default: [] },
    // Incremented on every status change (and only then).
    version: { type: Number, default: 0, min: 0 },
    assignedTo: { type: ObjectId, ref: 'User', default: null },
    firstResponseAt: { type: Date, default: null },
    nextFollowUpAt: { type: Date, default: null },
    notes: {
      type: [noteSchema],
      default: [],
      validate: { validator: (v) => v.length <= MAX_NOTES, message: `At most ${MAX_NOTES} notes` },
    },
    tags: {
      type: [{ type: String, trim: true, minlength: 1, maxlength: 40 }],
      default: [],
      validate: { validator: (v) => v.length <= MAX_TAGS, message: `At most ${MAX_TAGS} tags` },
    },
    activity: { type: [activitySchema], default: [] },
    isSpam: { type: Boolean, default: false },
    spamReason: { type: String, maxlength: 60 },
    duplicateOf: { type: ObjectId, ref: 'Lead', default: null },
    wonValuePaise: { type: Number, min: 0, validate: Number.isInteger },
  },
  { timestamps: true },
);

// A lead needs some way to reach the person, and the demo number block is reserved for demo leads.
leadSchema.pre('validate', function checkContact() {
  const { phone, phoneRaw, email, isDemo } = this.contact ?? {};
  if (!phone && !phoneRaw && !email) {
    this.invalidate('contact.phone', 'A phone number or an email is required');
  }
  const inDemoBlock = Boolean(phone) && DEMO_PHONE_PATTERN.test(phone);
  if (isDemo && !inDemoBlock) {
    this.invalidate('contact.isDemo', 'Demo leads must use a number from the demo block');
  }
  if (!isDemo && inDemoBlock) {
    this.invalidate('contact.phone', 'The demo number block is reserved for demo leads');
  }
  if (this.source === 'web_form' && this.consent?.given !== true) {
    this.invalidate('consent.given', 'Consent is required for web form leads');
  }
});

// Every list sorts with `_id` as the last key (a stable order for "Load more" paging). A sort key
// that no index ends with forces MongoDB to read the whole tenant and sort it in memory, so each
// index below that serves a sort ends in the same `_id` tie-breaker. Measured with
// scripts/explainQueries.js: see docs/engineering-notes.md ("Lead indexes").
// Newest first (inbox, board columns): all leads of a business, or one status.
leadSchema.index({ businessId: 1, createdAt: -1, _id: -1 });
leadSchema.index({ businessId: 1, status: 1, createdAt: -1, _id: -1 });
leadSchema.index({ agencyId: 1, createdAt: -1 });
// Duplicate lookup at intake (same phone, last 30 days).
leadSchema.index({ businessId: 1, 'contact.phone': 1, createdAt: -1 });
// Today's follow-ups due: nextFollowUpAt <= now, soonest first.
leadSchema.index({ businessId: 1, nextFollowUpAt: 1, _id: 1 });
// "Oldest awaiting" sort (unanswered first, oldest first) and the awaiting-first-reply filter.
leadSchema.index({ businessId: 1, firstResponseAt: 1, createdAt: 1, _id: 1 });
// "Hot first" inbox sort (approved extension of the PRD 7.4 list).
leadSchema.index({ businessId: 1, 'ai.score': -1, createdAt: -1, _id: -1 });
// The job sweeper's cross-tenant scan for leads still waiting for triage. Partial, so it holds only
// pending leads: tiny, and it never grows with the size of the collection.
leadSchema.index(
  { createdAt: 1, _id: 1 },
  { name: 'ai_pending_sweep', partialFilterExpression: { 'ai.status': 'pending' } },
);
leadSchema.index(
  { businessId: 1, source: 1, externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $exists: true } } },
);

export const Lead = mongoose.model('Lead', leadSchema);
