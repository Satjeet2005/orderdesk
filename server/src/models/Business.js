import mongoose from 'mongoose';
import { randomToken } from '../utils/randomToken.js';

export const VERTICALS = ['real_estate', 'clinic', 'coaching', 'generic'];
export const TONES = ['friendly', 'formal'];
export const MAX_KNOWLEDGE = 4000;

const businessSchema = new mongoose.Schema(
  {
    agencyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agency', required: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    vertical: { type: String, enum: VERTICALS, default: 'generic' },
    city: { type: String, trim: true, maxlength: 80 },
    serviceAreas: {
      type: [{ type: String, trim: true, maxlength: 60 }],
      validate: [(v) => v.length <= 20, 'At most 20 service areas'],
    },
    website: { type: String, trim: true, maxlength: 300 },
    tone: { type: String, enum: TONES, default: 'friendly' },
    // Short business facts: the only facts the AI may use in replies (PRD N2, no RAG).
    knowledge: { type: String, maxlength: MAX_KNOWLEDGE },
    whatsappDisplayNumber: { type: String, match: /^\+[1-9]\d{6,14}$/ },
    // The form and integration fields are filled in properly in Sprint 1 and 2; the keys are
    // generated now so the unique index never sees two missing values.
    form: {
      // 24 random bytes (192 bits), base64url: unguessable, safe in a URL.
      publicKey: { type: String, required: true, unique: true, default: () => randomToken(24) },
      askBudget: { type: Boolean, default: true },
      askTimeline: { type: Boolean, default: true },
      consentText: { type: String, maxlength: 400 },
      consentVersion: { type: Number, default: 1 },
      isEnabled: { type: Boolean, default: true },
    },
    meta: {
      verifyToken: { type: String, default: () => randomToken(24) },
      // AES-GCM ciphertext of the webhook secret (Sprint 2). Never selected by default and never
      // returned by any endpoint.
      secretEnc: {
        type: { ciphertext: String, iv: String, tag: String },
        select: false,
      },
      secretRotatedAt: Date,
    },
    isArchived: { type: Boolean, default: false },
  },
  { timestamps: true },
);

businessSchema.index({ agencyId: 1, name: 1 });

export const Business = mongoose.model('Business', businessSchema);
