import { asyncHandler } from '../utils/asyncHandler.js';
import * as forms from '../services/formSettingsService.js';

export const get = asyncHandler(async (req, res) => {
  res.json({ form: await forms.getFormSettings(req.user, req.params.id) });
});
export const update = asyncHandler(async (req, res) => {
  res.json({ form: await forms.updateFormSettings(req.user, req.params.id, req.body) });
});
export const rotate = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ form: await forms.rotateFormKey(req.user, req.params.id) });
});
