/**
 * One call shape for every LLM: generateJson({ system, prompt, schema }) -> object.
 * Failures are normal here. Callers always have a non-AI path.
 */
export class AiUnavailable extends Error {}

/** The service is working, and won't read or answer this one text. `unsafe`: it says the content is why. */
export class AiRefused extends Error {
  constructor(reason) {
    super(`AI provider refused the text: ${reason}`);
    this.unsafe = ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'content_filter'].includes(reason);
  }
}

const strip = (s) => s.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();

async function post(url, headers, body, timeoutMs) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    // Google names the limit that was hit (per minute, per day); worth a log line.
    const details = (await res.json().catch(() => null))?.error?.details ?? [];
    const quota = (Array.isArray(details) ? details : []).flatMap((d) => d.violations ?? []).map((v) => `${v.quotaId} ${v.quotaValue ?? ''}`.trim()).join(', ');
    const err = new Error(`AI provider returned ${res.status}${quota ? ` (${quota})` : ''}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function gemini({ GEMINI_API_KEY: key, GEMINI_MODEL: model }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  return async ({ system, prompt, schema, timeoutMs }) => {
    const data = await post(url, { 'x-goog-api-key': key }, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema },
    }, timeoutMs);
    const [answer] = data.candidates ?? [];
    const text = answer?.content?.parts?.map((p) => p.text ?? '').join('');
    if (data.promptFeedback?.blockReason) throw new AiRefused(data.promptFeedback.blockReason);
    if (!text && ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(answer?.finishReason)) throw new AiRefused(answer.finishReason);
    return text;
  };
}

/** Groq, OpenRouter, Ollama and anything else with an OpenAI-style endpoint. */
function openai({ AI_BASE_URL: base, AI_API_KEY: key, AI_MODEL: model }) {
  return async ({ system, prompt, schema, timeoutMs }) => {
    const data = await post(`${base.replace(/\/$/, '')}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, {
      model,
      messages: [
        { role: 'system', content: `${system}\nReply with JSON only, matching this schema: ${JSON.stringify(schema)}` },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.4,
    }, timeoutMs);
    const [answer] = data.choices ?? [];
    if (answer?.finish_reason === 'content_filter') throw new AiRefused('content_filter');
    return answer?.message?.content;
  };
}

export class AiProvider {
  /** `use` counts the day's requests. Without it there is no limit. */
  constructor(env, { log, call, use, now = Date.now } = {}) {
    this.log = log;
    this.use = use;
    this.now = now;
    this.timeoutMs = env.AI_TIMEOUT_MS ?? 8000;
    this.call = call ?? { gemini, openai }[env.AI_PROVIDER]?.(env) ?? null;
    this.failures = 0;
    this.openUntil = 0;
  }

  get enabled() {
    return Boolean(this.call);
  }

  get available() {
    return this.enabled && this.now() >= this.openUntil;
  }

  /** For features that ask by themselves, all day: available, with enough left today for the people using chat and Ask. */
  get spare() {
    return this.available && (this.use?.spare ?? true);
  }

  async generateJson({ system, prompt, schema, validate, timeoutMs = this.timeoutMs, retries = 0 }) {
    if (!this.available) throw new AiUnavailable('AI is not available');
    for (let attempt = 0; ; attempt += 1) {
      try {
        this.use?.add();
        const text = await this.call({ system, prompt, schema, timeoutMs });
        const out = validate.parse(JSON.parse(strip(text ?? '')));
        this.failures = 0;
        return out;
      } catch (err) {
        if (err instanceof AiRefused) throw err; // about this text, so it must not pause the AI for everyone
        // Quota errors open the breaker at once; other faults after three in a row.
        this.failures += 1;
        const quota = err.status === 429 || err.status === 401 || err.status === 403;
        if (quota || this.failures >= 3) {
          this.openUntil = this.now() + Math.min(600_000, 30_000 * 2 ** Math.min(5, Math.max(0, this.failures - (quota ? 1 : 3))));
          this.log?.warn({ status: err.status, err: err.message }, 'AI paused; using fallbacks');
        }
        if (attempt >= retries || !this.available) throw new AiUnavailable(err.message);
      }
    }
  }
}
