// Gemini adapter for the single LLM module (SRS-L-001). It uses the REST generateContent
// endpoint with schema-constrained JSON output (generationConfig.responseMimeType +
// responseJsonSchema), checked against Google's Gemini API reference on 2026-11-30.
// - Temperature is 0 (SRS-L-009). Google notes it is ignored on Gemini 3.6 Flash and newer,
//   but honoured on 3.5 Flash-Lite, the default.
// - It only ever receives masked text (SRS-M-001). The exact request goes back to the
//   pipeline, which logs it (SRS-M-006).
// - 429 and 5xx are retried with backoff, honouring Google's retryDelay. Calls are
//   optionally spaced out for free-tier rate limits.
// DATA NOTE (PRD A8): on Google's free tier, prompts may be used to improve Google's
// products. Use a paid (billing-enabled) project for anything beyond synthetic test data.
import type { FieldName } from '@nyaya/shared';
import type { FlagRequest, LlmCall, LlmService, StructureRequest } from './LlmService.js';
import { buildFlagPrompt, buildStructurePrompt } from './prompts.js';
import { flagsJsonSchema, structureJsonSchema } from './schemas.js';
import { FIELD_NAMES } from '@nyaya/shared';

export interface GeminiSettings {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Minimum gap between calls (free-tier rate limits). */
  minGapMs?: number;
  retryBaseMs?: number;
}

export class GeminiRequestError extends Error {
  constructor(
    public readonly status: number,
    detail: string,
  ) {
    super(`Gemini request failed (${status}): ${detail}`);
    this.name = 'GeminiRequestError';
  }
}

export class GeminiLlmService implements LlmService {
  readonly provider: string;
  private queue: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(private readonly s: GeminiSettings) {
    this.provider = `gemini:${s.model}`;
  }

  private generate(prompt: { system: string; user: string; temperature: number }, schema: unknown): Promise<unknown> {
    const run = async () => {
      const f = this.s.fetch ?? fetch;
      const base = this.s.baseUrl ?? 'https://generativelanguage.googleapis.com';
      for (let attempt = 0; ; attempt++) {
        const wait = this.last + (this.s.minGapMs ?? 0) - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        this.last = Date.now();
        const res = await f(`${base}/v1beta/models/${encodeURIComponent(this.s.model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.s.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: prompt.system }] },
            contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
            generationConfig: {
              temperature: prompt.temperature,
              responseMimeType: 'application/json',
              responseJsonSchema: schema,
            },
          }),
        });
        if (res.ok) {
          const json: any = await res.json();
          const cand = json.candidates?.[0];
          const text = (cand?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
          if (!text) {
            const why = json.promptFeedback?.blockReason ?? cand?.finishReason ?? 'no candidates';
            throw new GeminiRequestError(200, `no text returned (${why})`);
          }
          try {
            return JSON.parse(text);
          } catch {
            // Unparseable output fails zod validation upstream, which retries once (SRS-L-006).
            return { __unparseable: text.slice(0, 2000) };
          }
        }
        const body = await res.text();
        if ((res.status === 429 || res.status >= 500) && attempt < 3) {
          const retry = /"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(body);
          const ms = retry ? Number(retry[1]) * 1000 : (this.s.retryBaseMs ?? 2000) * 2 ** attempt;
          await new Promise((r) => setTimeout(r, ms));
          continue;
        }
        throw new GeminiRequestError(res.status, body.slice(0, 400));
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async structure(req: StructureRequest): Promise<LlmCall> {
    const prompt = buildStructurePrompt(req);
    const fields: FieldName[] = req.only_section ? [req.only_section] : FIELD_NAMES;
    return { provider: this.provider, request: prompt, output: await this.generate(prompt, structureJsonSchema(fields)) };
  }

  async flag(req: FlagRequest): Promise<LlmCall> {
    const prompt = buildFlagPrompt(req);
    return { provider: this.provider, request: prompt, output: await this.generate(prompt, flagsJsonSchema) };
  }
}
