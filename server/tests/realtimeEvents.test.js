import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { Lead } from '../src/models/Lead.js';
import { Job } from '../src/models/Job.js';
import { createLead } from '../src/services/leadIntake.js';
import { runTriage } from '../src/services/ai/triageService.js';
import { addNote, deleteNote, updateLead } from '../src/services/leadService.js';
import { transitionLead } from '../src/services/leadPipeline.js';
import { createReply, markSent } from '../src/services/replyService.js';
import { toSessionUser } from '../src/services/liveAccount.js';
import { EVENTS, PAYLOAD_KEYS, setRealtime } from '../src/sockets/events.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { buildWorld } from './helpers/world.js';
import { aiConfig, aiFixture, fakeLlm, jobFor, llmError, triageOutput } from './helpers/ai.js';

// The keys are written out here on purpose, NOT imported from the source: adding a key to an event
// (a name, a phone, a summary, a message) must fail this file, not silently pass.
const EXACT = {
  'lead:created': ['businessId', 'createdAt', 'leadId', 'source'],
  'lead:triaged': ['businessId', 'language', 'leadId', 'score', 'urgency'],
  'lead:updated': ['assignedTo', 'businessId', 'leadId', 'status', 'updatedAt', 'version'],
};

let sent;
let w;
const NAME = 'Zorblax Quentin';
const PHONE = '+919812345678';
const EMAIL = 'zorblax.quentin@example.com';
const TEXT = 'unique-message-marker 2BHK chahiye jaldi';

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Job.init()]);
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
  sent = [];
  setRealtime({ emitTo: (rooms, event, payload) => sent.push({ rooms, event, payload }) });
});
afterEach(() => setRealtime(null));

const owner = () => toSessionUser(w.ownerA1.user);
const scopeA1 = () => ({ agencyId: w.agencyA._id, businessId: w.a1._id });
const newLead = (extra = {}) =>
  createLead({
    scope: scopeA1(),
    source: 'web_form',
    contact: { name: NAME, phone: PHONE, email: EMAIL },
    message: TEXT,
    consent: { given: true, textVersion: 1 },
    ...extra,
  });

const keysOf = (e) => Object.keys(e.payload).sort();
const only = (event) => sent.filter((s) => s.event === event);

describe('the contract: exact payload keys', () => {
  it('the source declares the same keys as this file', () => {
    expect({ ...PAYLOAD_KEYS }).toEqual(EXACT);
    expect(Object.values(EVENTS).sort()).toEqual(Object.keys(EXACT).sort());
  });

  it("lead:created carries exactly these keys, to exactly the lead's own two rooms", async () => {
    const { lead } = await newLead();
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe('lead:created');
    expect(keysOf(sent[0])).toEqual(EXACT['lead:created']);
    expect(sent[0].rooms.sort()).toEqual(
      [`agency:${w.agencyA._id}`, `business:${w.a1._id}`].sort(),
    );
    expect(sent[0].payload).toMatchObject({
      leadId: String(lead._id),
      businessId: String(w.a1._id),
      source: 'web_form',
    });
  });

  it('lead:triaged carries exactly these keys (no summary, no requirement, no evidence)', async () => {
    const { lead, agency } = await aiFixture();
    await runTriage(jobFor(lead), { config: aiConfig(), llm: fakeLlm(triageOutput()) });
    const [event] = only('lead:triaged');
    expect(event).toBeTruthy();
    expect(keysOf(event)).toEqual(EXACT['lead:triaged']);
    expect(event.rooms.sort()).toEqual(
      [`agency:${agency._id}`, `business:${lead.businessId}`].sort(),
    );
    expect(event.payload.leadId).toBe(String(lead._id));
    expect(typeof event.payload.score).toBe('number');
    expect(event.payload.language).toBe('hinglish');
    expect(JSON.stringify(event.payload)).not.toContain('2BHK');
  });

  it('lead:updated carries exactly these keys for every kind of change', async () => {
    const { lead } = await newLead();
    sent.length = 0;
    const id = String(lead._id);
    await updateLead(owner(), id, { assignedTo: String(w.staffA1.user._id) });
    const { version } = await Lead.findById(id).lean();
    await transitionLead(owner(), id, { to: 'contacted', expectedVersion: version });
    await addNote(owner(), id, { type: 'note', text: 'secret-note-text' });
    const updated = only('lead:updated');
    expect(updated.length).toBeGreaterThanOrEqual(3);
    for (const e of updated) {
      expect(keysOf(e)).toEqual(EXACT['lead:updated']);
      expect(e.payload.leadId).toBe(id);
    }
  });
});

describe('no personal data, ever', () => {
  it('nothing sent through any flow contains the name, phone, e-mail, message or note text', async () => {
    const { lead } = await newLead();
    const id = String(lead._id);
    await updateLead(owner(), id, { assignedTo: String(w.staffA1.user._id) });
    const note = await addNote(owner(), id, { type: 'note', text: 'secret-note-text' });
    await deleteNote(
      owner(),
      id,
      String(note.notes?.at(-1)?._id ?? note.id ?? ''),
      new Date(),
    ).catch(() => null);
    const reply = await createReply(owner(), id, {
      channel: 'whatsapp',
      text: 'secret-reply-text',
    });
    await markSent(owner(), reply.id);
    expect(sent.length).toBeGreaterThanOrEqual(4);
    const wire = JSON.stringify(sent);
    for (const secret of [
      NAME,
      'Zorblax',
      PHONE,
      '9812345678',
      EMAIL,
      'unique-message-marker',
      'secret-note-text',
      'secret-reply-text',
    ]) {
      expect(wire).not.toContain(secret);
    }
  });
});

describe('emitted only after a successful write, and only for a real change', () => {
  it('a replayed external id (no new lead) emits nothing', async () => {
    await newLead({ externalId: 'ext-1' });
    expect(sent).toHaveLength(1);
    const again = await newLead({ externalId: 'ext-1' });
    expect(again.created).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('an invalid lead (rejected before the write) emits nothing', async () => {
    await expect(newLead({ source: 'not-a-source' })).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });

  it('a stale version (409) and a refused move emit nothing', async () => {
    const { lead } = await newLead();
    sent.length = 0;
    await expect(
      transitionLead(owner(), String(lead._id), { to: 'contacted', expectedVersion: 99 }),
    ).rejects.toThrow();
    await expect(
      transitionLead(owner(), String(lead._id), { to: 'won', expectedVersion: 0 }),
    ).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });

  it('a request for another tenant (404) emits nothing', async () => {
    const { lead } = await newLead();
    sent.length = 0;
    const stranger = toSessionUser(w.ownerB1.user);
    await expect(updateLead(stranger, String(lead._id), { assignedTo: null })).rejects.toThrow();
    await expect(
      addNote(stranger, String(lead._id), { type: 'note', text: 'x' }),
    ).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });

  it('a no-op update (nothing changed) emits nothing', async () => {
    const { lead } = await newLead();
    sent.length = 0;
    await updateLead(owner(), String(lead._id), { assignedTo: null }); // already unassigned
    expect(only('lead:updated')).toHaveLength(0);
  });

  it('a failed triage emits nothing; a successful one emits once', async () => {
    const { lead } = await aiFixture();
    await expect(
      runTriage(jobFor(lead), { config: aiConfig(), llm: fakeLlm(llmError('unavailable')) }),
    ).rejects.toThrow();
    expect(sent).toHaveLength(0);
    await runTriage(jobFor(lead), { config: aiConfig(), llm: fakeLlm(triageOutput()) });
    expect(only('lead:triaged')).toHaveLength(1);
  });

  it('a draft reply (no first response yet marked) emits nothing; sending it emits lead:updated once', async () => {
    const { lead } = await newLead();
    sent.length = 0;
    const reply = await createReply(owner(), String(lead._id), { channel: 'whatsapp', text: 'hi' });
    expect(sent).toHaveLength(0);
    await markSent(owner(), reply.id);
    expect(only('lead:updated')).toHaveLength(1);
    await markSent(owner(), reply.id); // already sent: same answer, no second event
    expect(only('lead:updated')).toHaveLength(1);
  });

  it('a failure to notify never fails the request that caused it', async () => {
    setRealtime({
      emitTo: () => {
        throw new Error('socket layer down');
      },
    });
    const { created } = await newLead();
    expect(created).toBe(true);
  });
});
