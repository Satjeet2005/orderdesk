import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

// One document per agency per day (`day` is YYYY-MM-DD in TZ_APP) counting model calls and tokens
// (PRD 7.11). A document with `agencyId: null` is the deployment-wide counter for that day: it holds
// the global cap and `lastCallAt`, which spaces calls out across every process.
// No personal data: counters only.
const aiUsageSchema = new mongoose.Schema(
  {
    agencyId: { type: ObjectId, default: null },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    calls: { type: Number, default: 0, min: 0 },
    inputTokens: { type: Number, default: 0, min: 0 },
    outputTokens: { type: Number, default: 0, min: 0 },
    lastCallAt: { type: Date },
  },
  { timestamps: false },
);

aiUsageSchema.index({ agencyId: 1, day: 1 }, { unique: true });

export const AiUsage = mongoose.model('AiUsage', aiUsageSchema);
