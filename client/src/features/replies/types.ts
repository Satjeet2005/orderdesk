// Shapes the reply API returns (server/src/services/replyService.js).
export type ReplyChannel = 'whatsapp' | 'email';
export type ReplyStatus = 'draft' | 'sent' | 'discarded';
export type GuardFlag =
  'url_removed' | 'phone_removed' | 'email_removed' | 'unverified_amount' | 'unsupported_fact';

export interface Reply {
  id: string;
  leadId: string;
  channel: ReplyChannel;
  language: string | null;
  /** What would be sent: the edited text, else the draft. */
  text: string;
  draftText: string;
  finalText: string | null;
  origin: 'ai' | 'manual';
  status: ReplyStatus;
  openedAt: string | null;
  sentAt: string | null;
  createdBy: string | null;
  sentBy: string | null;
  model: string | null;
  promptVersion: string | null;
  guardrailFlags: GuardFlag[];
  /** Built on the server. `url` is null when it cannot be used (see `disabledReason`). */
  link: { url: string | null; disabledReason: 'demo_number' | 'no_phone' | 'no_email' | null };
  createdAt: string;
}
