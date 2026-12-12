import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { inject } from 'vitest';

// Each test file connects to its own database on the shared server, so files can run in parallel.
export async function startDb() {
  await mongoose.connect(inject('mongoUri'), {
    dbName: `test_${randomUUID().replaceAll('-', '')}`,
  });
}

export async function stopDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

export async function clearDb() {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}
