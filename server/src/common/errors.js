import { isUnreachable } from '../database/problems.js';

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** False for text that would look empty: only spaces, control or zero-width characters. */
export const canBeSeen = (text) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(text);

/** Validate with a zod schema or throw a 400 naming the first bad field. */
export function parse(schema, value) {
  const r = schema.safeParse(value ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue.path.join('.');
  throw new HttpError(400, 'invalid_input', field ? `${field}: ${issue.message}` : issue.message);
}

export function errorHandler(log) {
  // Express identifies error middleware by its four arguments.
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    if (res.headersSent) return res.destroy(err);
    if (err instanceof HttpError) {
      if (err.extra.retryAfter) res.set('Retry-After', String(err.extra.retryAfter));
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'The request body is not valid JSON.' } });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'too_large', message: 'The request body is too large.' } });
    }
    // What Express itself can't read: a broken address, an unknown encoding.
    if (err instanceof URIError || err?.expose) {
      return res.status(err.status ?? 400).json({ error: { code: 'bad_request', message: 'That request could not be read.' } });
    }
    log.error({ err, path: req.path }, 'request failed');
    if (isUnreachable(err)) {
      return res.set('Retry-After', '5').status(503).json({ error: { code: 'database_unavailable', message: 'We can’t reach our records right now. Try again in a moment.' } });
    }
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong on our side. Try again.' } });
  };
}
