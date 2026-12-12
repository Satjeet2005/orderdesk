import mongoose from 'mongoose';

export const ROLES = ['customer', 'staff', 'owner'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'customer' },
    // SHA-256 of the current refresh token (rotation); never the token itself.
    refreshTokenHash: { type: String, select: false },
    // Hash of the token just replaced + when. Lets a tab that lost a refresh race be told
    // apart from a stolen, replayed token (see authService.refresh).
    previousRefreshTokenHash: { type: String, select: false },
    refreshRotatedAt: { type: Date, select: false },
  },
  { timestamps: true },
);

export const User = mongoose.model('User', userSchema);
