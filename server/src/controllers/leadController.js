import { asyncHandler } from '../utils/asyncHandler.js';
import * as leads from '../services/leadService.js';
import { transitionLead } from '../services/leadPipeline.js';
import { rerunTriage } from '../services/ai/triageRerun.js';

export const list = asyncHandler(async (req, res) => {
  res.json(await leads.listLeads(req.user, req.params.id, req.query));
});
export const team = asyncHandler(async (req, res) => {
  res.json(await leads.listTeam(req.user, req.params.id));
});
export const today = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await leads.todayQueue(req.user, req.params.id));
});
export const create = asyncHandler(async (req, res) => {
  const { lead, created } = await leads.createManualLead(req.user, req.params.id, {
    ...req.body,
    idempotencyKey: req.validatedHeaders?.['idempotency-key'],
  });
  res.status(created ? 201 : 200).json({ lead }); // 200: a replay of the same Idempotency-Key
});
export const get = asyncHandler(async (req, res) => {
  res.json({ lead: await leads.getLead(req.user, req.params.id) });
});
export const update = asyncHandler(async (req, res) => {
  res.json({ lead: await leads.updateLead(req.user, req.params.id, req.body) });
});
export const addNote = asyncHandler(async (req, res) => {
  res.status(201).json({ lead: await leads.addNote(req.user, req.params.id, req.body) });
});
export const removeNote = asyncHandler(async (req, res) => {
  res.json({ lead: await leads.deleteNote(req.user, req.params.id, req.params.noteId) });
});
export const rerun = asyncHandler(async (req, res) => {
  res.status(202).json({ lead: await rerunTriage(req.user, req.params.id) });
});
export const remove = asyncHandler(async (req, res) => {
  res.json(await leads.deleteLead(req.user, req.params.id));
});
export const transition = asyncHandler(async (req, res) => {
  res.json({ lead: await transitionLead(req.user, req.params.id, req.body) });
});
