import { http } from '../../api/http';

export interface MetaSettings {
  provider: 'meta_ads_sim';
  label: string;
  simulated: true;
  webhookPath: string;
  /** Null when the server does not know its own public address (PUBLIC_API_URL unset). */
  webhookUrl: string | null;
  verifyToken: string;
  configured: boolean;
  /** "••••••••" and the last four characters. Never the secret. */
  secretHint: string | null;
  secretRotatedAt: string | null;
}
/** Only the rotate response carries `secret`, once. */
export type RotatedMeta = MetaSettings & { secret: string };

export interface SimulatedLeadResult {
  simulated: true;
  label: string;
  received: number;
  created: number;
  duplicates: number;
  rejected: number;
}

export async function getMeta(businessId: string): Promise<MetaSettings> {
  const { data } = await http.get<{ meta: MetaSettings }>(
    `/businesses/${businessId}/integrations/meta`,
  );
  return data.meta;
}

export async function rotateMetaSecret(businessId: string): Promise<RotatedMeta> {
  const { data } = await http.post<{ meta: RotatedMeta }>(
    `/businesses/${businessId}/integrations/meta/rotate-secret`,
    { confirmRotate: true },
  );
  return data.meta;
}

export async function sendTestLead(
  businessId: string,
  body: { template?: number; leadgenId?: string } = {},
): Promise<SimulatedLeadResult> {
  const { data } = await http.post<{ result: SimulatedLeadResult }>(
    `/businesses/${businessId}/simulate/meta-lead`,
    body,
  );
  return data.result;
}
