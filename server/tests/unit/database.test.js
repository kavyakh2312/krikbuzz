import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../../src/common/errors.js';
import { connectAdvice, isUnreachable, uriProblem } from '../../src/database/problems.js';

const { MongoNetworkError, MongoServerError } = mongoose.mongo;
const SECRET = 'hunter2secret';

describe('the MongoDB connection string', () => {
  it.each(['mongodb+srv://fan:pw@cluster0.abcde.mongodb.net/krikbuzz?retryWrites=true&w=majority', 'mongodb://127.0.0.1:27017/test'])('takes %s', (uri) => {
    expect(uriProblem(uri)).toBeNull();
  });

  it.each([
    [undefined, /not set/],
    ['', /not set/],
    [`https://fan:${SECRET}@cloud.mongodb.com`, /must start with/],
    [`mongodb+srv://<username>:${SECRET}@<cluster>.mongodb.net/krikbuzz`, /placeholder/],
  ])('explains what is wrong, and never repeats it', (uri, says) => {
    expect(uriProblem(uri)).toMatch(says);
    expect(uriProblem(uri)).not.toContain(SECRET);
  });
});

describe('a database that can’t be used', () => {
  it.each([
    [Object.assign(new Error('bad auth : authentication failed'), { code: 8000 }), /login/],
    [Object.assign(new Error('not allowed'), { code: 13 }), /write access/],
    [Object.assign(new Error('querySrv ENOTFOUND'), { syscall: 'querySrv' }), /address was not found/],
    [new MongoNetworkError('connect ETIMEDOUT'), /Network Access/],
    [new mongoose.Error.MongooseServerSelectionError('no servers'), /Network Access/],
  ])('says what to check', (err, says) => { expect(connectAdvice(err)).toMatch(says); });

  it('leaves other failures alone', () => {
    expect(connectAdvice(new TypeError('x is not a function'))).toBeNull();
    expect(isUnreachable(new MongoServerError({ message: 'E11000 duplicate key', code: 11000 }))).toBe(false);
  });

  it('answers 503 while it is away, and 500 for a fault of our own', async () => {
    const app = express();
    app.get('/away', () => { throw new MongoNetworkError('connection 5 to 10.0.0.1 closed'); });
    app.get('/broken', () => { throw new Error('oops'); });
    app.use(errorHandler({ error() {} }));
    const away = await request(app).get('/away');
    expect(away.status).toBe(503);
    expect(away.headers['retry-after']).toBe('5');
    expect(away.body.error.code).toBe('database_unavailable');
    expect(away.text).not.toContain('10.0.0.1');
    expect((await request(app).get('/broken')).status).toBe(500);
  });
});
