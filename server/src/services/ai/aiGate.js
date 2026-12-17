import { env } from '../../config/env.js';
import { isConfigured } from './llmService.js';

/**
 * May this agency's leads reach the model at all? Two reasons for "no":
 *  - not_configured: there is no GEMINI_API_KEY
 *  - ai_not_enabled: free tier (Google may use free-tier input to improve its products) and the
 *    agency is neither the seeded demo agency nor a sandbox agency
 */
export function aiAvailability(agency, config = env) {
  if (!isConfigured(config)) return { ok: false, code: 'not_configured' };
  if (config.GEMINI_TIER !== 'paid' && !agency?.isDemo && !agency?.isSandbox) {
    return { ok: false, code: 'ai_not_enabled' };
  }
  return { ok: true };
}
