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
