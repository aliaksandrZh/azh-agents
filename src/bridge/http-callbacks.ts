import type { CallbackPoster } from "./ports.ts";

export interface HttpCallbacksConfig {
  baseUrl: string;
  runToken: string;
  timeoutMs: number;
  log: (line: string) => void;
}

export function createCallbackPoster(config: HttpCallbacksConfig): CallbackPoster {
  const { baseUrl, runToken, timeoutMs, log } = config;
  return async (route, body) => {
    try {
      const response = await fetch(`${baseUrl}/events`, {
        method: "post",
        headers: {
          "content-type": "application/json",
          "x-run-token": runToken,
        },
        body: JSON.stringify({ route, body }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return { ok: true, status: response.status, retryable: false, detail: "" };
      const detail = (await response.text()).slice(0, 400);
      log(`POST /${route} -> ${response.status} ${detail}\n`);
      return {
        ok: false,
        status: response.status,
        retryable: response.status === 429 || response.status === 408 || response.status >= 500,
        detail,
      };
    } catch (error) {
      log(`POST /${route} transport failure: ${(error as Error)?.message ?? error}\n`);
      return { ok: false, retryable: true, status: 0, detail: String((error as Error)?.message ?? error) };
    }
  };
}
