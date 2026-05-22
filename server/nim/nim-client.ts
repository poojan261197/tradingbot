export const NIM_MODELS = {
  SENTIMENT: "moonshotai/kimi-k2-instruct-0905",
  REASONING: "deepseek-ai/deepseek-v3.2",
  GENERAL: "mistralai/mistral-nemotron",
  CODE: "deepseek-ai/deepseek-coder-6.7b-instruct",
} as const;

const NIM_BASE_URL = "https://integrate.api.nvidia.com/v1";
const NIM_REQUESTS_PER_MINUTE = Math.min(
  40,
  Math.max(1, parseInt(process.env.NIM_REQUESTS_PER_MINUTE ?? "20", 10) || 20),
);
const NIM_TIMEOUT_MS = Math.min(
  120_000,
  Math.max(5_000, parseInt(process.env.NIM_TIMEOUT_MS ?? "60000", 10) || 60_000),
);

function isNimEnabled(): boolean {
  const enabled = (process.env.NIM_ENABLED ?? "true").trim().toLowerCase();
  return enabled !== "0" && enabled !== "false" && hasNimApiKey();
}

function hasNimApiKey(): boolean {
  const apiKey = process.env.NIM_API_KEY?.trim() ?? "";
  return apiKey.length > 0 && apiKey !== "your_nvidia_nim_api_key_here";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readContent(payload: any): string | null {
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === "string" && content.trim().length > 0 ? content.trim() : null;
}

export class NimClient {
  private requestTimestamps: number[] = [];
  private queue: Promise<void> = Promise.resolve();
  private lastSuccessfulCall: string | null = null;

  async askModel(
    model: string,
    systemPrompt: string,
    userPrompt: string,
    maxTokens = 300,
  ): Promise<string | null> {
    return this.askWithRetry(model, systemPrompt, userPrompt, maxTokens);
  }

  async askWithRetry(
    model: string,
    systemPrompt: string,
    userPrompt: string,
    maxTokens = 300,
  ): Promise<string | null> {
    if (!isNimEnabled()) return null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.reserveRateLimitSlot();
        const response = await this.sendRequest(model, systemPrompt, userPrompt, maxTokens);
        this.lastSuccessfulCall = new Date().toISOString();
        return response;
      } catch (error) {
        const status = error instanceof NimHttpError ? error.status : null;
        const retryable = status === 429 || status === 503;
        if (!retryable || attempt === 2) {
          console.warn(`[NIM] ${model} request failed: ${error instanceof Error ? error.message : String(error)}`);
          return null;
        }
        const baseDelay = status === 429 ? 5_000 : 500;
        await sleep(baseDelay * Math.pow(2, attempt));
      }
    }

    return null;
  }

  getStatus() {
    this.pruneRateWindow(Date.now());
    return {
      enabled: isNimEnabled(),
      api_key_set: hasNimApiKey(),
      last_successful_call: this.lastSuccessfulCall,
      requests_last_minute: this.requestTimestamps.length,
      models: {
        sentiment: NIM_MODELS.SENTIMENT,
        reasoning: NIM_MODELS.REASONING,
        general: NIM_MODELS.GENERAL,
      },
    };
  }

  private async sendRequest(
    model: string,
    systemPrompt: string,
    userPrompt: string,
    maxTokens: number,
  ): Promise<string> {
    const apiKey = process.env.NIM_API_KEY?.trim();
    if (!apiKey || apiKey === "your_nvidia_nim_api_key_here") throw new Error("missing_nim_api_key");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), NIM_TIMEOUT_MS);
    try {
      const response = await fetch(`${NIM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature: 0.1,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new NimHttpError(response.status, await readNimError(response));
      }

      const content = readContent(await response.json());
      if (!content) throw new Error("empty_nim_response");
      return content;
    } finally {
      clearTimeout(timeout);
    }
  }

  private reserveRateLimitSlot(): Promise<void> {
    const next = this.queue.then(async () => {
      while (true) {
        const now = Date.now();
        this.pruneRateWindow(now);
        if (this.requestTimestamps.length < NIM_REQUESTS_PER_MINUTE) {
          this.requestTimestamps.push(now);
          return;
        }
        const oldest = this.requestTimestamps[0] ?? now;
        await sleep(Math.max(250, 60_000 - (now - oldest)));
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private pruneRateWindow(now: number): void {
    while (this.requestTimestamps.length > 0 && now - this.requestTimestamps[0]! >= 60_000) {
      this.requestTimestamps.shift();
    }
  }
}

class NimHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`nim_http_${status}:${message}`);
  }
}

async function readNimError(response: Response): Promise<string> {
  try {
    const payload = await response.json();
    const message =
      typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.error?.message === "string"
          ? payload.error.message
          : typeof payload?.message === "string"
            ? payload.message
            : "error";
    return message.slice(0, 200);
  } catch {
    return "error";
  }
}

export const nimClient = new NimClient();
