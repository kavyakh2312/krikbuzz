const KEY = 'krikbuzz.session';

export const session = {
  get: () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } },
  set: (s) => (s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY)),
};

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? 'Something went wrong. Try again.');
    this.status = status;
    this.code = body?.error?.code;
    this.retryAfter = body?.error?.retryAfter;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const token = session.get()?.token;
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, { error: { code: 'offline', message: "Can't reach Krikbuzz. Check your connection and try again." } });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(res.status, data);
  }
  return data;
}
