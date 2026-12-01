import { describe, expect, it } from "vitest";
import { NimClient, resolveNimApiKeys, resolveNimModels } from "./nim-client";

describe("resolveNimModels", () => {
  it("uses active NVIDIA-compatible defaults instead of deprecated endpoints", () => {
    expect(resolveNimModels({})).toEqual({
      SENTIMENT: "nvidia/nemotron-3.5-lightning-30b-a3b",
      REASONING: "nvidia/nemotron-3.5-lightning-30b-a3b",
      GENERAL: "nvidia/nemotron-3.5-lightning-30b-a3b",
      CODE: "nvidia/nemotron-3.5-lightning-30b-a3b",
    });
  });

  it("allows every role to be changed without a code release", () => {
    expect(
      resolveNimModels({
        NIM_SENTIMENT_MODEL: "custom/sentiment",
        NIM_REASONING_MODEL: "custom/reasoning",
        NIM_GENERAL_MODEL: "custom/general",
        NIM_CODE_MODEL: "custom/code",
      }),
    ).toEqual({
      SENTIMENT: "custom/sentiment",
      REASONING: "custom/reasoning",
      GENERAL: "custom/general",
      CODE: "custom/code",
    });
  });
});

describe("NIM key pools", () => {
  it("deduplicates role, shared-pool, and legacy keys in priority order", () => {
    expect(resolveNimApiKeys("sentiment", {
      NIM_SENTIMENT_API_KEYS: "role-a,role-b",
      NIM_API_KEYS: "role-b,shared-c",
      NIM_API_KEY: "legacy-d",
    })).toEqual(["role-a", "role-b", "shared-c", "legacy-d"]);
  });

  it("fails over immediately when one key is rate limited", async () => {
    const usedKeys: string[] = [];
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get("Authorization") ?? "";
      usedKeys.push(authorization.replace("Bearer ", ""));
      if (authorization.endsWith("key-one")) {
        return new Response(JSON.stringify({ error: { message: "limited" } }), { status: 429, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const client = new NimClient({ NIM_ENABLED: "true", NIM_API_KEYS: "key-one,key-two", NIM_QUEUE_MAX_WAIT_MS: "0" }, fakeFetch);
    await expect(client.askRole("general", "system", "user")).resolves.toBe("ok");
    expect(usedKeys).toEqual(["key-one", "key-two"]);
    expect(client.getStatus().roles.general).toMatchObject({ key_count: 2, cooling_down_keys: 1 });
  });
});
