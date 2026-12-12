import { MongoMemoryServer } from 'mongodb-memory-server';

// Starts ONE in-memory mongod for the whole run; each test file gets its own database on it.
export default async function setup(project) {
  const mongod = await MongoMemoryServer.create();
  project.provide('mongoUri', mongod.getUri());
  return async () => {
    await mongod.stop();
  };
}
