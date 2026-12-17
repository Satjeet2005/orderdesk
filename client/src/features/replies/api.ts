import { http } from '../../api/http';
import type { Reply, ReplyChannel } from './types';

export async function listReplies(leadId: string): Promise<Reply[]> {
  const { data } = await http.get<{ replies: Reply[] }>(`/leads/${leadId}/replies`);
  return data.replies;
}

export interface DraftInput {
  channel: ReplyChannel;
  instruction?: string;
  /** With text the person wrote it themselves and no model is involved. */
  text?: string;
}
export async function createReply(leadId: string, input: DraftInput): Promise<Reply> {
  const { data } = await http.post<{ reply: Reply }>(`/leads/${leadId}/replies`, input);
  return data.reply;
}

export async function editReply(replyId: string, finalText: string): Promise<Reply> {
  const { data } = await http.patch<{ reply: Reply }>(`/replies/${replyId}`, { finalText });
  return data.reply;
}

/** The person opened the wa.me / mailto link. Never means anything was delivered. */
export async function markOpened(replyId: string): Promise<Reply> {
  const { data } = await http.post<{ reply: Reply }>(`/replies/${replyId}/opened`);
  return data.reply;
}

export async function markSent(replyId: string): Promise<Reply> {
  const { data } = await http.post<{ reply: Reply }>(`/replies/${replyId}/mark-sent`);
  return data.reply;
}
