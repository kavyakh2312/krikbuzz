// A throwaway MongoDB for the automated tests only. The app itself always uses MONGODB_URI.
// It is a single-node replica set, because transactions need one.
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

const VERSION = '7.0.24';

/** Launch takes 5 to 7 s on a slow disk, too near the default limit of 10. */
export const startTestMongo = () => MongoMemoryReplSet.create({ binary: { version: VERSION }, instanceOpts: [{ launchTimeout: 60_000 }], replSet: { count: 1, storageEngine: 'wiredTiger' } });
