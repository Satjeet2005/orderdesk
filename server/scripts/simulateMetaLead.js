// Posts ONE simulated Meta Lead Ads delivery to a running API over real HTTP, signed with the
// business's webhook secret. For manual testing; the in-app "Send a test lead" button does the
// same through the same verification function.
//
//   META_SIM_SECRET=whsec_... node scripts/simulateMetaLead.js --url http://localhost:4000 --business <id> [--leadgen-id <id>]
//
// The secret comes from the environment (not an argument) so it stays out of shell history and the
// process list. It is shown once, when the secret is created or rotated in Settings > Integrations.
// Sending the same --leadgen-id twice simulates a replay: the second delivery creates no lead.
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { buildSimulatedPayload } from '../src/services/metaSim.js';
import { signBody, SIGNATURE_HEADER } from '../src/services/metaWebhook.js';

export async function sendSimulatedLead({
  baseUrl,
  businessId,
  secret,
  leadgenId,
  fetchImpl = fetch,
}) {
  const raw = Buffer.from(JSON.stringify(buildSimulatedPayload({ leadgenId })), 'utf8');
  const res = await fetchImpl(
    `${baseUrl.replace(/\/+$/, '')}/api/v1/webhooks/meta-sim/${businessId}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: signBody(raw, secret) },
      body: raw,
    },
  );
  return { status: res.status, body: await res.text() };
}

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string', default: 'http://localhost:4000' },
      business: { type: 'string' },
      'leadgen-id': { type: 'string' },
    },
  });
  const secret = process.env.META_SIM_SECRET;
  if (!values.business || !secret) {
    process.stderr.write(
      'Usage: META_SIM_SECRET=whsec_... node scripts/simulateMetaLead.js --business <id> [--url <api>] [--leadgen-id <id>]\n',
    );
    process.exit(2);
  }
  const { status, body } = await sendSimulatedLead({
    baseUrl: values.url,
    businessId: values.business,
    secret,
    leadgenId: values['leadgen-id'],
  });
  process.stdout.write(`HTTP ${status} ${body}\n`);
  process.exit(status === 200 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    process.stderr.write(`Failed: ${err?.message ?? err}\n`);
    process.exit(1);
  });
}
