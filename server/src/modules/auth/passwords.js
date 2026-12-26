import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

/*
 * Hashing one password is a fifth of a second of solid arithmetic. On the main thread, fifty
 * people signing up at once held every ball up for seconds, so it has threads of its own.
 */
const ROUNDS = 10;
const MOST = Math.max(1, Math.min(4, availableParallelism() - 1));
const idle = [];
const waiting = [];
let running = 0;

function start() {
  // No environment: these threads need none of the server's secrets.
  const worker = new Worker(new URL('./hashing.js', import.meta.url), { execArgv: [], env: {} });
  running += 1;
  const settle = (how, value) => { const { job } = worker; worker.job = null; job?.[how](value); };
  worker.on('message', ({ error, result }) => {
    if (error) settle('reject', new Error(error)); else settle('resolve', result);
    worker.unref(); // an idle thread doesn't keep the process alive
    idle.push(worker);
    next();
  });
  worker.on('error', (err) => settle('reject', err));
  worker.on('exit', () => {
    running -= 1;
    if (idle.includes(worker)) idle.splice(idle.indexOf(worker), 1);
    settle('reject', new Error('a hashing thread stopped'));
    next();
  });
  return worker;
}

function next() {
  while (waiting.length && (idle.length || running < MOST)) {
    const worker = idle.pop() ?? start();
    worker.job = waiting.shift();
    worker.ref();
    worker.postMessage(worker.job.task);
  }
}

const run = (task) => new Promise((resolve, reject) => { waiting.push({ task, resolve, reject }); next(); });
export const hashPassword = (password) => run({ password, rounds: ROUNDS });
export const checkPassword = (password, hash) => run({ password, hash });
