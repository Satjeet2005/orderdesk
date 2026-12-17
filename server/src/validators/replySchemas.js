import { z } from 'zod';
import { MAX_REPLY_TEXT, REPLY_CHANNELS } from '../models/Reply.js';

const replyText = z.string().trim().min(1).max(MAX_REPLY_TEXT);

// With `text`: the person wrote it, no model is involved. Without: the model drafts it.
export const draftReplyBody = z.strictObject({
  channel: z.enum(REPLY_CHANNELS).default('whatsapp'),
  instruction: z.string().trim().max(200).optional(),
  text: replyText.optional(),
});

export const editReplyBody = z.strictObject({ finalText: replyText });
