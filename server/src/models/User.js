import mongoose from 'mongoose';
import { BUSINESS_ROLES, ROLES } from '../config/constants.js';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    // No default: a role is always chosen explicitly by server code, never assumed.
    role: { type: String, enum: ROLES, required: true },
    agencyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agency', required: true, index: true },
    // Required for business roles, must be empty for agency_admin (checked below).
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', default: null },
    isActive: { type: Boolean, default: true },
    // True for users created with a temporary password: they must set their own first.
    mustChangePassword: { type: Boolean, default: false },
    // Seeded demo logins: protected from password changes and deactivation in DEMO_MODE.
    isDemoAccount: { type: Boolean, default: false },
    // SHA-256 of the current refresh token (rotation); never the token itself.
    refreshTokenHash: { type: String, select: false },
    // Hash of the token just replaced + when. Lets a tab that lost a refresh race be told
    // apart from a stolen, replayed token (see authService.refresh).
    previousRefreshTokenHash: { type: String, select: false },
    refreshRotatedAt: { type: Date, select: false },
  },
  { timestamps: true },
);

// Role and business must agree: an admin belongs to the agency only; owners and staff belong
// to exactly one business. Enforced here so no code path can create an inconsistent user.
userSchema.pre('validate', function checkRoleScope() {
  if (this.role === 'agency_admin' && this.businessId) {
    this.invalidate('businessId', 'agency_admin must not belong to a business');
  }
  if (BUSINESS_ROLES.includes(this.role) && !this.businessId) {
    this.invalidate('businessId', `${this.role} must belong to a business`);
  }
});

export const User = mongoose.model('User', userSchema);
