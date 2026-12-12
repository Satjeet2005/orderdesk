// MEASUREMENT TOOL, not part of the app and not a seed. Run: node scripts/explainQueries.js [--leads 50000]
//
// Starts its OWN throwaway in-memory MongoDB (mongodb-memory-server), generates N fictional leads
// with the demo seed generator, builds the Lead model's real indexes, then runs explain("executionStats")
// for the query shapes the app really issues. It never connects to any other database, never reads .env
// and writes nothing to disk; everything vanishes when it exits.
//
// The queries are CAPTURED from the real service functions (listLeads, todayQueue) through Mongoose's
// debug hook, so this cannot drift from the code. The duplicate lookup is copied from
// services/leadIntake.js (it sits inside a larger function); keep the two in step.
//
// Reports per query: winning plan stages, index used, keys and docs examined, documents returned, and
// the docsExamined / nReturned ratio. Rows marked !! have a COLLSCAN or a ratio above 10.
//
// Data is the demo generator's: 60% of leads belong to one business (Northstar), so that business
// is the worst case for tenant size. Business ids are random per run; numbers vary a little run to run
// only in timings, not in plans or counts.
import { parseArgs } from 'node:util';
import { MongoMemoryServer } from 'mongodb-memory-server';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/unused', // never connected to: env validation only
  JWT_ACCESS_SECRET: 'explain-script-access-secret-0123456789',
  JWT_REFRESH_SECRET: 'explain-script-refresh-secret-0123456789',
  LOG_LEVEL: 'silent',
});

const out = (line) => process.stdout.write(`${line}\n`);
const fail = (line) => process.stderr.write(`${line}\n`);

const { values } = parseArgs({ options: { leads: { type: 'string', default: '1500' } } });
const TOTAL = Number(values.leads);
if (!Number.isInteger(TOTAL) || TOTAL < 100 || TOTAL > 200_000) {
  fail('--leads must be an integer from 100 to 200000');
  process.exit(1);
}

const { default: mongoose } = await import('mongoose');
const { Lead } = await import('../src/models/Lead.js');
const { Agency } = await import('../src/models/Agency.js');
const { Business } = await import('../src/models/Business.js');
const { User } = await import('../src/models/User.js');
const { runSeed } = await import('./seed.js');
const { generateLeads } = await import('./seedLeads.js');
const { listLeads, todayQueue } = await import('../src/services/leadService.js');
const { listLeadsQuery } = await import('../src/validators/leadSchemas.js');

const mongod = await MongoMemoryServer.create();
try {
  await mongoose.connect(mongod.getUri(), { dbName: 'explain_throwaway' });
  await Promise.all([Agency.init(), Business.init(), User.init(), Lead.init()]);

  // Tenants via the real seed path (no leads), then the leads in bulk here (the CLI seed caps at 10,000).
  await runSeed({ leads: 0, bcryptCost: 4 });
  const [agency, businesses, users] = await Promise.all([
    Agency.findOne().lean(),
    Business.find().sort({ createdAt: 1, _id: 1 }).lean(),
    User.find().lean(),
  ]);
  const now = new Date();
  const docs = generateLeads({ now, tenants: { agency, businesses, users }, total: TOTAL });
  for (let i = 0; i < docs.length; i += 2000) await Lead.insertMany(docs.slice(i, i + 2000));

  // The biggest tenant, and a real owner of it.
  const counts = await Lead.aggregate([{ $group: { _id: '$businessId', n: { $sum: 1 } } }]);
  counts.sort((a, b) => b.n - a.n);
  const business = businesses.find((b) => String(b._id) === String(counts[0]._id));
  const owner = users.find(
    (u) => u.role === 'business_owner' && String(u.businessId) === String(business._id),
  );
  const actor = { ...owner, id: String(owner._id) };
  const bid = String(business._id);
  const sample = await Lead.findOne({ businessId: business._id, assignedTo: { $ne: null } }).lean();
  const assignee = String(sample.assignedTo);
  const aLead = await Lead.findOne({
    businessId: business._id,
    'contact.phone': { $ne: null },
  }).lean();
  const word = (aLead.message || 'flat').split(/\s+/).find((w) => w.length > 4) ?? 'flat';

  // ---- capture the queries the real functions issue ---------------------------------------------
  let captured = [];
  mongoose.set('debug', (collection, method, ...args) => {
    if (collection === 'leads') captured.push({ method, filter: args[0], options: args[1] ?? {} });
  });
  const capture = async (fn) => {
    captured = [];
    await fn();
    return captured.map((c) => ({ ...c }));
  };
  const parse = (qs) => listLeadsQuery.parse(Object.fromEntries(new URLSearchParams(qs).entries()));
  const parseMany = (pairs) => {
    const sp = new URLSearchParams(pairs);
    const obj = {};
    for (const k of new Set(sp.keys())) obj[k] = sp.getAll(k).length > 1 ? sp.getAll(k) : sp.get(k);
    return listLeadsQuery.parse(obj);
  };
  const list = (qs) => () =>
    listLeads(
      actor,
      bid,
      qs.includes('status=') && qs.split('status=').length > 2 ? parseMany(qs) : parse(qs),
    );
  const day = 86_400_000;
  const scenarios = [
    ['list: default (spam hidden, sort hot)', list('')],
    ['list: sort=newest (client default)', list('sort=newest')],
    ['list: sort=oldest_awaiting', list('sort=oldest_awaiting')],
    ['list: status=new', list('status=new&sort=newest')],
    ['list: status=new&status=contacted', list('status=new&status=contacted&sort=newest')],
    ['list: source=web_form', list('source=web_form&sort=newest')],
    ['list: assignedTo=<user>', list(`assignedTo=${assignee}&sort=newest`)],
    ['list: assignedTo=unassigned', list('assignedTo=unassigned&sort=newest')],
    ['list: awaiting=true', list('awaiting=true&sort=newest')],
    ['list: urgency=hot', list('urgency=hot&sort=newest')],
    ['list: language=hinglish', list('language=hinglish&sort=newest')],
    ['list: duplicate=true', list('duplicate=true&sort=newest')],
    ['list: spam=only', list('spam=only&sort=newest')],
    [
      'list: date range, last 14 days',
      list(`from=${new Date(now - 14 * day).toISOString()}&sort=newest`),
    ],
    ['list: deep page (page 20, limit 25)', list('page=20&limit=25&sort=newest')],
    [
      'search: q=<name fragment>',
      list(`q=${encodeURIComponent(aLead.contact.name.slice(0, 4))}&sort=newest`),
    ],
    [
      'search: q=<phone digits>',
      list(`q=${aLead.contact.phone.replace(/\D/g, '').slice(-6)}&sort=newest`),
    ],
    ['search: q=<message word>', list(`q=${encodeURIComponent(word)}&sort=newest`)],
    ['search: q=<no match>', list('q=zzzqqxx&sort=newest')],
    ['today: awaiting + follow-ups due', () => todayQueue(actor, bid, now)],
    ...['new', 'contacted', 'qualified', 'visit', 'negotiation', 'won', 'lost'].map((s) => [
      `board column: ${s} (page 1, limit 10)`,
      list(`status=${s}&sort=newest&limit=10`),
    ]),
    ['board column: new, page 3 (limit 10)', list('status=new&sort=newest&limit=10&page=3')],
    [
      'duplicate lookup (intake, same phone, 30 days)',
      () =>
        Lead.findOne({
          businessId: business._id,
          'contact.phone': aLead.contact.phone,
          createdAt: { $gte: new Date(now.getTime() - 30 * day), $lte: now },
        })
          .sort({ createdAt: -1 })
          .select('_id')
          .lean(),
    ],
  ];

  // ---- explain ------------------------------------------------------------------------------------
  const coll = mongoose.connection.db.collection('leads');
  const walk = (node, out = []) => {
    if (!node) return out;
    out.push(node);
    walk(node.inputStage, out);
    walk(node.queryPlan, out); // aggregate explain nests the scan under queryPlan
    (node.inputStages ?? []).forEach((s) => walk(s, out));
    return out;
  };
  const findStats = (e) => e.executionStats ?? e.stages?.[0]?.$cursor?.executionStats;
  const findPlanner = (e) => e.queryPlanner ?? e.stages?.[0]?.$cursor?.queryPlanner;
  const summarise = (explain) => {
    const stats = findStats(explain);
    const stages = walk(findPlanner(explain).winningPlan);
    const names = stages.map((s) => s.stage);
    return {
      plan: names.join(' > '),
      index: [...new Set(stages.map((s) => s.indexName).filter(Boolean))].join(', ') || '-',
      keys: stats.totalKeysExamined,
      docs: stats.totalDocsExamined,
      returned: stats.nReturned,
      ms: stats.executionTimeMillis,
      collscan: names.includes('COLLSCAN'),
      memSort: names.includes('SORT'),
    };
  };

  const rows = [];
  for (const [name, fn] of scenarios) {
    const queries = await capture(fn);
    let i = 0;
    for (const q of queries) {
      i += 1;
      let explain;
      if (q.method === 'countDocuments') {
        explain = await coll
          .aggregate([{ $match: q.filter }, { $group: { _id: 1, n: { $sum: 1 } } }])
          .explain('executionStats');
      } else {
        const { sort, skip, limit, projection } = q.options;
        let cursor = coll.find(q.filter, { projection });
        if (sort) cursor = cursor.sort(sort);
        if (skip) cursor = cursor.skip(skip);
        if (limit) cursor = cursor.limit(limit);
        explain = await cursor.explain('executionStats');
      }
      const s = summarise(explain);
      const kind = q.method === 'countDocuments' ? 'count' : 'find';
      // A count returns one number, so its denominator is the number of documents it counted.
      if (kind === 'count') s.returned = await coll.countDocuments(q.filter);
      const ratio = s.returned ? s.docs / s.returned : s.docs;
      rows.push({
        name: queries.length > 1 ? `${name} [${kind} ${i}]` : name,
        ...s,
        ratio,
        flag: s.collscan || ratio > 10 ? '!!' : '',
      });
    }
  }

  const total = await Lead.countDocuments({});
  const inBiz = await Lead.countDocuments({ businessId: business._id });
  out(`\nLeads in collection: ${total}; in the tested business: ${inBiz}\n`);
  out(
    ['flag', 'query', 'winning plan', 'index', 'keys', 'docs', 'returned', 'docs/ret', 'ms'].join(
      ' | ',
    ),
  );
  for (const r of rows) {
    out(
      [
        r.flag || '  ',
        r.name,
        r.plan,
        r.index,
        r.keys,
        r.docs,
        r.returned,
        r.returned ? r.ratio.toFixed(1) : `${r.docs}/0`,
        r.ms,
      ].join(' | '),
    );
  }
  out(`\nFlagged (COLLSCAN or ratio > 10): ${rows.filter((r) => r.flag).length} of ${rows.length}`);
  out(`In-memory SORT stages: ${rows.filter((r) => r.memSort).length}`);
} finally {
  await mongoose.disconnect();
  await mongod.stop();
}
