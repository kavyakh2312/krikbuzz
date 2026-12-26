import bcrypt from 'bcryptjs';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { User } from '../../database/models.js';
import { canBeSeen, HttpError, parse } from '../../common/errors.js';
import { enforceLimit } from '../../common/rateLimit.js';
import { checkNames } from '../../community/names.js';
import { checkPassword, hashPassword } from './passwords.js';

// bcrypt ignores everything past 72 bytes, so refuse it instead of truncating silently.
const password = z.string().min(6, 'must be at least 6 characters').refine((p) => Buffer.byteLength(p) <= 72, 'must be at most 72 bytes');
const email = z.string().trim().toLowerCase().max(254).pipe(z.email('must be a valid email address'));
const signupBody = z.object({ email, password, name: z.string().trim().min(1, 'is required').max(40).refine(canBeSeen, 'is required') });
const loginBody = z.object({ email, password: z.string().min(1).max(200) });

export const publicUser = (u) => ({ id: String(u._id), email: u.email, name: u.name, role: u.role });

export class AuthService {
  constructor({ secret, limiter }) {
    this.secret = secret;
    this.limiter = limiter;
    this.dummyHash = bcrypt.hashSync('no such user', 10);
  }

  session(user) {
    // Only the id goes in the token. Role and status are read on every request,
    // so a demotion or ban applies at once.
    const token = jwt.sign({}, this.secret, { subject: String(user._id), expiresIn: '7d', algorithm: 'HS256' });
    return { token, user: publicUser(user) };
  }

  async signup(input) {
    checkNames([['name', input.name]]); // chat and the leaderboard show it to everybody
    const passwordHash = await hashPassword(input.password);
    try {
      return this.session(await User.create({ email: input.email, name: input.name, passwordHash }));
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Log in instead.');
      throw err;
    }
  }

  async login(input) {
    const user = await User.findOne({ email: input.email }).lean();
    // Compare even when there is no such user, so timing does not reveal it.
    const ok = await checkPassword(input.password, user?.passwordHash ?? this.dummyHash);
    if (!user || !ok) throw new HttpError(401, 'bad_credentials', 'Email or password is incorrect.');
    if (user.status !== 'active') throw new HttpError(403, 'account_disabled', 'This account is disabled.');
    return this.session(user);
  }

  async ensureAdmin(adminEmail, adminPassword) {
    if (!adminEmail || !adminPassword) return;
    const passwordHash = await hashPassword(adminPassword);
    await User.updateOne(
      { email: adminEmail.toLowerCase() },
      { $set: { role: 'admin', status: 'active', passwordHash }, $setOnInsert: { name: 'Match admin' } },
      { upsert: true },
    );
  }

  async #userFrom(req) {
    const [scheme, token] = (req.get('authorization') ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
    let id;
    try {
      id = jwt.verify(token, this.secret, { algorithms: ['HS256'] }).sub;
    } catch {
      return null;
    }
    if (!/^[0-9a-f]{24}$/.test(id ?? '')) return null;
    const user = await User.findById(id).lean();
    return user?.status === 'active' ? user : null;
  }

  optional = async (req, _res, next) => {
    req.user = await this.#userFrom(req);
    next();
  };

  required = async (req, res, next) => {
    req.user = await this.#userFrom(req);
    if (!req.user) throw new HttpError(401, 'unauthorized', 'Log in to do this.');
    next();
  };

  admin = [this.required, (req, _res, next) => {
    if (req.user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Only an admin can do this.');
    next();
  }];

  router() {
    const r = Router();
    r.post('/signup', async (req, res) => {
      await enforceLimit(this.limiter, `signup:${req.ip}`, 300, 3_600_000, 'Too many new accounts from this network. Try again later.');
      res.status(201).json(await this.signup(parse(signupBody, req.body)));
    });
    r.post('/login', async (req, res) => {
      const body = parse(loginBody, req.body);
      await enforceLimit(this.limiter, `login-from:${req.ip}`, 300, 300_000, 'Too many login attempts from this network. Wait a few minutes.');
      await enforceLimit(this.limiter, `login:${req.ip}:${body.email}`, 20, 300_000, 'Too many login attempts. Wait a few minutes.');
      res.json(await this.login(body));
    });
    r.get('/me', this.required, (req, res) => res.json({ user: publicUser(req.user) }));
    return r;
  }
}
