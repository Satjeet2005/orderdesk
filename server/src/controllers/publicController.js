import { asyncHandler } from '../utils/asyncHandler.js';
import * as forms from '../services/publicFormService.js';

// req.publicBusiness is set by the loadForm middleware (unknown/disabled/archived are 404 there).
export const getForm = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store'); // the token inside is per request
  res.json(forms.getFormConfig(req.publicBusiness));
});

export const submit = asyncHandler(async (req, res) => {
  const { created } = await forms.submitForm({
    business: req.publicBusiness,
    idempotencyKey: req.validatedHeaders['idempotency-key'],
    body: req.body,
  });
  // 201 the first time, 200 for a replay. Never a lead id or any internal data.
  res.status(created ? 201 : 200).json({ ok: true });
});
