import { http } from '../../api/http';

export interface FormSettings {
  isEnabled: boolean;
  askBudget: boolean;
  askTimeline: boolean;
  /** What the owner typed; null means the default wording is used. */
  consentText: string | null;
  effectiveConsentText: string;
  consentVersion: number;
  publicKey: string;
  hostedUrl: string;
  scriptUrl: string;
  snippet: string;
}

export interface FormSettingsPatch {
  isEnabled?: boolean;
  askBudget?: boolean;
  askTimeline?: boolean;
  consentText?: string | null;
}

export async function getFormSettings(businessId: string): Promise<FormSettings> {
  const { data } = await http.get<{ form: FormSettings }>(`/businesses/${businessId}/form`);
  return data.form;
}
export async function updateFormSettings(businessId: string, patch: FormSettingsPatch) {
  const { data } = await http.patch<{ form: FormSettings }>(
    `/businesses/${businessId}/form`,
    patch,
  );
  return data.form;
}
export async function rotateFormKey(businessId: string): Promise<FormSettings> {
  const { data } = await http.post<{ form: FormSettings }>(
    `/businesses/${businessId}/form/rotate-key`,
    { confirmRotate: true },
  );
  return data.form;
}
