import { asyncHandler } from '../utils/asyncHandler.js';
import * as replies from '../services/replyService.js';

export const list = asyncHandler(async (req, res) => {
  res.json({ replies: await replies.listReplies(req.user, req.params.id) });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ reply: await replies.createReply(req.user, req.params.id, req.body) });
});
export const edit = asyncHandler(async (req, res) => {
  res.json({ reply: await replies.editReply(req.user, req.params.id, req.body) });
});
export const opened = asyncHandler(async (req, res) => {
  res.json({ reply: await replies.markOpened(req.user, req.params.id) });
});
export const markSent = asyncHandler(async (req, res) => {
  res.json({ reply: await replies.markSent(req.user, req.params.id) });
});
