import mongoose from 'mongoose';
import { LANGUAGES } from './Lead.js';

export const REPLY_CHANNELS = ['whatsapp', 'email'];
export const REPLY_STATUSES = ['draft', 'sent', 'discarded'];
export const REPLY_FLAGS = [
  'url_removed',
  'phone_removed',
  'email_removed',
  'unverified_amount',
  'unsupported_fact',
];
export const MAX_REPLY_TEXT = 1000;
export const MAX_REPLIES_PER_LEAD = 50;

// A message a person may send to a lead. Drafted by the model or typed by hand; ALWAYS sent by a
// human, outside this app (a wa.me or mailto link). "openedAt" means the link was opened, never
// that anything was delivered. Personal data lives in the text, so a Reply is erased with its lead.
const replySchema = new mongoose.Schema(
  {
    agencyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agency', required: true },
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true },
    channel: { type: String, enum: REPLY_CHANNELS, required: true },
    language: { type: String, enum: LANGUAGES },
    draftText: { type: String, required: true, maxlength: MAX_REPLY_TEXT },
    // What the person actually sends: set by an edit, or copied from draftText when marked sent.
    finalText: { type: String, maxlength: MAX_REPLY_TEXT },
    origin: { type: String, enum: ['ai', 'manual'], required: true },
    status: { type: String, enum: REPLY_STATUSES, default: 'draft' },
    openedAt: Date,
    sentAt: Date,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    model: { type: String, maxlength: 80 },
    promptVersion: { type: String, maxlength: 40 },
    guardrailFlags: { type: [{ type: String, enum: REPLY_FLAGS }], default: [] },
  },
  { timestamps: true },
);

replySchema.index({ leadId: 1, createdAt: -1 });
replySchema.index({ agencyId: 1, businessId: 1 });

export const Reply = mongoose.model('Reply', replySchema);
