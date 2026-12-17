import http from 'node:http';
import { env } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';
import { createWorker } from './jobs/worker.js';
import { handlers } from './jobs/handlers.js';
import { sweepPendingLeads } from './jobs/sweeper.js';

await connectDb();
const server = http.createServer(createApp());
server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'API listening'));

// The job worker runs inside this process (PRD 13.5). It is started here, not in createApp, so
// tests and anything that only imports the app never poll the database.
const worker = createWorker({
  handlers,
  pollMs: env.JOB_POLL_MS,
  logger,
  // Only sweep for pending leads when something can triage them, or the jobs would just fail.
  periodic: handlers.triage_lead
    ? [{ name: 'sweep_pending_leads', everyMs: 60_000, run: (now) => sweepPendingLeads({ now }) }]
    : [],
});
worker.start();

// Graceful shutdown: stop accepting connections, then close Mongo.
async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  server.close(async () => {
    await worker.stop(); // let the job in progress finish before the database goes away
    await disconnectDb();
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
