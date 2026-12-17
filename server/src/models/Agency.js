import mongoose from 'mongoose';

const agencySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    slug: { type: String, required: true, unique: true, lowercase: true },
    // True for self-signups while DEMO_MODE is on: lower AI budget, purged after a TTL.
    isSandbox: { type: Boolean, default: false },
    // True only for the seeded demo agency (fictional data). With the free Gemini tier, only demo and
    // sandbox agencies may reach the model: Google may use free-tier input to improve its products.
    isDemo: { type: Boolean, default: false },
    // Set right after the first admin exists (the admin needs the agency id first).
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export const Agency = mongoose.model('Agency', agencySchema);
