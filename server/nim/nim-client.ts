export interface NimModelConfig {
  SENTIMENT: string;
  REASONING: string;
  GENERAL: string;
  CODE: string;
}

export type NimRole = "sentiment" | "reasoning" | "general" | "code";

const DEFAULT_NIM_MODELS: NimModelConfig = {
  SENTIMENT: "nvidia/nemotron-3.5-lightning-30b-a3b",
  REASONING: "nvidia/nemotron-3.5-lightning-30b-a3b",
  GENERAL: "nvidia/nemotron-3.5-lightning-30b-a3b",
  CODE: "nvidia/nemotron-3.5-lightning-30b-a3b",
};

function configuredModel(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

export function resolveNimModels(env: NodeJS.ProcessEnv = process.env): NimModelConfig {
  return {
    SENTIMENT: configuredModel(env.NIM_SENTIMENT_MODEL, DEFAULT_NIM_MODELS.SENTIMENT),
    REASONING: configuredModel(env.NIM_REASONING_MODEL, DEFAULT_NIM_MODELS.REASONING),
    GENERAL: configuredModel(env.NIM_GENERAL_MODEL, DEFAULT_NIM_MODELS.GENERAL),
    CODE: configuredModel(env.NIM_CODE_MODEL, DEFAULT_NIM_MODELS.CODE),
  };
}

export const NIM_MODELS = resolveNimModels();

function splitKeys(value: string | undefined): string[] {
  return (value ?? "").split(/[,;\r\n]+/).map((key) => key.trim())
    .filter((key) => key.length > 0 && key !== "your_nvidia_nim_api_key_here");
}

export function resolveNimApiKeys(role: NimRole, env: NodeJS.ProcessEnv = process.env): string[] {
  const roleName = `NIM_${role.toUpperCase()}_API_KEYS`;
  return Array.from(new Set([
    ...splitKeys(env[roleName]),
    ...splitKeys(env.NIM_API_KEYS),
    ...splitKeys(env.NIM_API_KEY),
  ]));
}

export function hasAnyNimApiKey(env: NodeJS.ProcessEnv = process.env): boolean {
  return (["sentiment", "reasoning", "general", "code"] as NimRole[]).some((role) => resolveNimApiKeys(role, env).length > 0);
}

interface KeyState {
  requestTimestamps: number[];
  cooldownUntil: number;
  lastError: string | null;
  lastSuccessfulCall: string | null;
}

interface ReservedKey { key: string; state: KeyState }

function intEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const value = parseInt(env[name] ?? String(fallback), 10);
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readContent(payload: any): string | null {
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === "string" && content.trim() ? content.trim() : null;
}

export class NimClient {
  private readonly states = new Map<string, KeyState>();
  private readonly cursors: Record<NimRole, number> = { sentiment: 0, reasoning: 0, general: 0, code: 0 };
  private readonly requestsPerMinute: number;
  private readonly timeoutMs: number;
  private readonly queueMaxWaitMs: number;
  private readonly cooldownMs: number;
  private readonly baseUrl: string;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.requestsPerMinute = intEnv(env, "NIM_REQUESTS_PER_MINUTE", 20, 1, 40);
    this.timeoutMs = intEnv(env, "NIM_TIMEOUT_MS", 20_000, 2_000, 120_000);
    this.queueMaxWaitMs = intEnv(env, "NIM_QUEUE_MAX_WAIT_MS", 3_000, 0, 30_000);
    this.cooldownMs = intEnv(env, "NIM_KEY_COOLDOWN_MS", 30_000, 1_000, 300_000);
    this.baseUrl = env.NIM_BASE_URL?.trim() || "https://integrate.api.nvidia.com/v1";
  }

  async askRole(role: NimRole, systemPrompt: string, userPrompt: string, maxTokens = 300, model?: string): Promise<string | null> {
    const roleModel = model ?? resolveNimModels(this.env)[role.toUpperCase() as keyof NimModelConfig];
    return this.askWithPool(role, roleModel, systemPrompt, userPrompt, maxTokens);
  }

  async askModel(model: string, systemPrompt: string, userPrompt: string, maxTokens = 300): Promise<string | null> {
    return this.askWithPool("general", model, systemPrompt, userPrompt, maxTokens);
  }

  async askWithRetry(model: string, systemPrompt: string, userPrompt: string, maxTokens = 300): Promise<string | null> {
    return this.askModel(model, systemPrompt, userPrompt, maxTokens);
  }

  getStatus() {
    const now = Date.now();
    const models = resolveNimModels(this.env);
    const roles = Object.fromEntries((["sentiment", "reasoning", "general", "code"] as NimRole[]).map((role) => {
      const keys = resolveNimApiKeys(role, this.env);
      const states = keys.map((key) => this.stateFor(key));
      states.forEach((state) => this.prune(state, now));
      return [role, { key_count: keys.length,
        available_keys: states.filter((state) => state.cooldownUntil <= now && state.requestTimestamps.length < this.requestsPerMinute).length,
        cooling_down_keys: states.filter((state) => state.cooldownUntil > now).length,
        requests_last_minute: states.reduce((sum, state) => sum + state.requestTimestamps.length, 0) }];
    }));
    const successes = Array.from(this.states.values()).map((state) => state.lastSuccessfulCall).filter((value): value is string => !!value).sort();
    return { enabled: this.isEnabled(), api_key_set: hasAnyNimApiKey(this.env), last_successful_call: successes.at(-1) ?? null,
      roles, models: { sentiment: models.SENTIMENT, reasoning: models.REASONING, general: models.GENERAL, code: models.CODE } };
  }

  private isEnabled(): boolean {
    const enabled = (this.env.NIM_ENABLED ?? "true").trim().toLowerCase();
    return enabled !== "0" && enabled !== "false" && hasAnyNimApiKey(this.env);
  }

  private async askWithPool(role: NimRole, model: string, systemPrompt: string, userPrompt: string, maxTokens: number): Promise<string | null> {
    if (!this.isEnabled()) return null;
    const keys = resolveNimApiKeys(role, this.env);
    const tried = new Set<string>();
    while (tried.size < keys.length) {
      let reserved: ReservedKey;
      try { reserved = await this.reserve(role, keys, tried); }
      catch (error) { console.warn(`[NIM] ${role} capacity unavailable: ${error instanceof Error ? error.message : String(error)}`); return null; }
      tried.add(reserved.key);
      try {
        const content = await this.sendRequest(reserved.key, model, systemPrompt, userPrompt, maxTokens);
        reserved.state.lastSuccessfulCall = new Date().toISOString();
        reserved.state.lastError = null;
        return content;
      } catch (error) {
        const status = error instanceof NimHttpError ? error.status : null;
        reserved.state.lastError = error instanceof Error ? error.message : String(error);
        if (status === 429 || status === 503) {
          reserved.state.cooldownUntil = Date.now() + Math.max(this.cooldownMs, error instanceof NimHttpError ? error.retryAfterMs : 0);
          continue;
        }
        console.warn(`[NIM] ${model} request failed: ${reserved.state.lastError}`);
        return null;
      }
    }
    console.warn(`[NIM] ${model} request failed across ${keys.length} configured key(s).`);
    return null;
  }

  private async reserve(role: NimRole, keys: string[], excluded: Set<string>): Promise<ReservedKey> {
    const deadline = Date.now() + this.queueMaxWaitMs;
    while (true) {
      const now = Date.now();
      for (let offset = 0; offset < keys.length; offset += 1) {
        const index = (this.cursors[role] + offset) % keys.length;
        const key = keys[index]!;
        if (excluded.has(key)) continue;
        const state = this.stateFor(key);
        this.prune(state, now);
        if (state.cooldownUntil <= now && state.requestTimestamps.length < this.requestsPerMinute) {
          state.requestTimestamps.push(now);
          this.cursors[role] = (index + 1) % keys.length;
          return { key, state };
        }
      }
      if (now >= deadline) throw new Error("nim_capacity_unavailable");
      await sleep(Math.min(250, Math.max(1, deadline - now)));
    }
  }

  private stateFor(key: string): KeyState {
    let state = this.states.get(key);
    if (!state) {
      state = { requestTimestamps: [], cooldownUntil: 0, lastError: null, lastSuccessfulCall: null };
      this.states.set(key, state);
    }
    return state;
  }

  private prune(state: KeyState, now: number): void {
    while (state.requestTimestamps.length && now - state.requestTimestamps[0]! >= 60_000) state.requestTimestamps.shift();
  }

  private async sendRequest(apiKey: string, model: string, systemPrompt: string, userPrompt: string, maxTokens: number): Promise<string> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
          max_tokens: maxTokens, temperature: 0.1, chat_template_kwargs: { enable_thinking: false } }),
        signal: controller.signal,
      });
      if (!response.ok) throw new NimHttpError(response.status, await readNimError(response), parseRetryAfter(response.headers.get("retry-after")));
      const content = readContent(await response.json());
      if (!content) throw new Error("empty_nim_response");
      return content;
    } finally {
      clearTimeout(timeout);
    }
  }
}

class NimHttpError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfterMs = 0) {
    super(`nim_http_${status}:${message}`);
  }
}

function parseRetryAfter(value: string | null): number {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = new Date(value).getTime();
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

async function readNimError(response: Response): Promise<string> {
  try {
    const payload = await response.json() as any;
    const message = typeof payload?.error === "string" ? payload.error
      : typeof payload?.error?.message === "string" ? payload.error.message
        : typeof payload?.message === "string" ? payload.message : "error";
    return message.slice(0, 200);
  } catch {
    return "error";
  }
}

export const nimClient = new NimClient();
