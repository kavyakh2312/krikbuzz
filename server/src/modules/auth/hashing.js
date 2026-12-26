// Runs on a thread of its own, started by passwords.js.
import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

parentPort.on('message', ({ password, rounds, hash }) => {
  try {
    parentPort.postMessage({ result: hash ? bcrypt.compareSync(password, hash) : bcrypt.hashSync(password, rounds) });
  } catch (err) {
    parentPort.postMessage({ error: err.message });
  }
});
