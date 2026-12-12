import mongoose from 'mongoose';
import { LEAD_SOURCES } from './Lead.js';

const { ObjectId } = mongoose.Schema.Types;

// What remains after a lead is erased (PRD 7.10, 9.7). Deliberately NO personal data and no
// content of any kind: not the name, phone, email, message, notes or attribution.
const leadTombstoneSchema = new mongoose.Schema(
  {
    agencyId: { type: ObjectId, required: true },
    businessId: { type: ObjectId, required: true },
    source: { type: String, enum: LEAD_SOURCES, required: true },
    createdAtOriginal: { type: Date, required: true },
    deletedAt: { type: Date, required: true },
    deletedBy: { type: ObjectId, required: true },
    reason: { type: String, required: true, maxlength: 60 },
  },
  { timestamps: false },
);

leadTombstoneSchema.index({ businessId: 1, deletedAt: -1 });

export const LeadTombstone = mongoose.model('LeadTombstone', leadTombstoneSchema);
