import http from 'node:http';
import { env } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';
import { createWorker } from './jobs/worker.js';
import { handlers } from './jobs/handlers.js';
import { buildPeriodic } from './jobs/periodic.js';
import { createRealtime } from './sockets/realtime.js';
import { setRealtime } from './sockets/events.js';

await connectDb();
const server = http.createServer(createApp());
const realtime = createRealtime(server); // Socket.io on the same port (PRD 17)
setRealtime(realtime);
server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'API listening'));

// The job worker runs inside this process (PRD 13.5). It is started here, not in createApp, so
// tests and anything that only imports the app never poll the database.
const worker = createWorker({
  handlers,
  pollMs: env.JOB_POLL_MS,
  logger,
  periodic: buildPeriodic(handlers),
});
worker.start();

// Graceful shutdown: stop accepting connections, then close Mongo.
async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  // Closing Socket.io also closes the HTTP server, after dropping every client.
  realtime.close(async () => {
    await worker.stop(); // let the job in progress finish before the database goes away
    await disconnectDb();
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
