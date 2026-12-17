// The simulated Meta Lead Ads payloads (PRD 10.4). Everything here is made up: the names, the
// campaigns and the phone numbers, which come from the reserved fictional block (+91 00000 xxxxx)
// so no real person can ever be messaged. Labelled "Meta Lead Ads (simulated)" everywhere.
import crypto from 'node:crypto';

export const META_SIM_LABEL = 'Meta Lead Ads (simulated)';

const TEMPLATES = [
  {
    name: 'Riya Demo',
    email: 'riya.demo@example.com',
    campaign: 'Spring Homes Mohali (simulated)',
    ad: 'Carousel 2BHK',
    answers: {
      what_are_you_looking_for: '2BHK flat near Sector 70, budget 55 to 65 lakh',
      when_do_you_want_to_move: 'Within the next two months',
    },
  },
  {
    name: 'Kabir Demo',
    email: 'kabir.demo@example.com',
    campaign: 'Smile Week Offer (simulated)',
    ad: 'Video 30s',
    answers: {
      what_are_you_looking_for: 'Teeth cleaning and a check-up this weekend',
      when_do_you_want_to_move: 'This week',
    },
  },
  {
    name: 'Simran Demo',
    email: 'simran.demo@example.com',
    campaign: 'Board Exam Batch (simulated)',
    ad: 'Static banner',
    answers: {
      what_are_you_looking_for: 'Maths and science coaching for class 10, evening batch',
      when_do_you_want_to_move: 'From next month',
    },
  },
  {
    name: 'Arjun Demo',
    email: 'arjun.demo@example.com',
    campaign: 'Festive Offer (simulated)',
    ad: 'Reel 15s',
    answers: { what_are_you_looking_for: 'Want to know prices and the next steps' },
  },
];

const randomDigits = (n) => Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('');

/**
 * One realistic `leadgen` webhook body. `leadgenId` makes it unique; passing the same id again is
 * how a replay is simulated.
 */
export function buildSimulatedPayload({ leadgenId, template, now = new Date() } = {}) {
  const t = TEMPLATES[template ?? crypto.randomInt(0, TEMPLATES.length)] ?? TEMPLATES[0];
  const field = (name, value) => ({ name, values: [value] });
  return {
    object: 'page',
    entry: [
      {
        id: 'simulated-page',
        time: Math.floor(now.getTime() / 1000),
        changes: [
          {
            field: 'leadgen',
            value: {
              leadgen_id: leadgenId ?? `sim_${crypto.randomBytes(9).toString('hex')}`,
              form_id: 'simulated-form',
              created_time: Math.floor(now.getTime() / 1000),
              campaign_name: t.campaign,
              ad_name: t.ad,
              field_data: [
                field('full_name', t.name),
                field('phone_number', `+9100000${randomDigits(5)}`),
                field('email', t.email),
                ...Object.entries(t.answers).map(([k, v]) => field(k, v)),
              ],
            },
          },
        ],
      },
    ],
  };
}
