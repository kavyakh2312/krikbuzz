// What to tell people when MongoDB Atlas isn't set up or can't be reached.
// Nothing here ever repeats the connection string: it has a password in it.

const HOW = 'Copy .env.example to .env and set MONGODB_URI to your MongoDB Atlas connection string. The README explains how.';

/** Why this connection string can't work, or null when it looks right. */
export function uriProblem(uri) {
  if (!uri) return `MONGODB_URI is not set. ${HOW}`;
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) return `MONGODB_URI must start with mongodb+srv:// or mongodb://. ${HOW}`;
  if (/[<>]/.test(uri)) return `MONGODB_URI still has a <placeholder> in it. ${HOW}`;
  return null;
}

const UNREACHABLE = new Set([
  'MongoServerSelectionError', 'MongooseServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError',
  'MongoNotConnectedError', 'MongoTopologyClosedError', 'MongoPoolClearedError', 'MongoPoolClosedError', 'MongoWaitQueueTimeoutError',
]);

/** True when the database couldn't be reached, as opposed to refusing or failing one request. */
export const isUnreachable = (err) => UNREACHABLE.has(err?.name);

/** What to check when the first connection fails, or null when the database isn't the cause. */
export function connectAdvice(err) {
  if (err?.code === 8000 || err?.code === 18 || /bad auth|authentication failed/i.test(err?.message ?? '')) {
    return 'MongoDB refused the login. Check the user name and password in MONGODB_URI. Special characters in the password must be URL-encoded.';
  }
  if (err?.code === 13) return 'The MongoDB user may not write to this database. Give it read and write access in Atlas, under Database Access.';
  if (/^query(Srv|Txt)$/.test(err?.syscall ?? '')) return 'The cluster’s address was not found. Check the host name in MONGODB_URI, and your internet connection.';
  if (err?.name === 'MongoParseError') return 'MONGODB_URI can’t be read. Copy the connection string from Atlas again, and URL-encode the password.';
  if (isUnreachable(err)) return 'MongoDB can’t be reached. Check that this computer’s IP address is allowed in Atlas, under Network Access, and that the cluster isn’t paused.';
  return null;
}
