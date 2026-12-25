import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AgentEvent, AgentEventsListener, AgentEventsListenerConfig } from "./events-listener.type.ts";
import { parseAgentEvent } from "./events-listener.parse.ts";

const AGENT_EVENTS_ENDPOINT = "/events";
const AGENT_TOKEN_HEADER = "x-run-token";

const respond = (res: ServerResponse, status: number): void => {
  res.writeHead(status);
  res.end();
};

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      raw += chunk;
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });

const handleRequest = async (
  config: AgentEventsListenerConfig,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  if (req.method !== "POST" || req.url !== AGENT_EVENTS_ENDPOINT) return respond(res, 404);
  const header = req.headers[AGENT_TOKEN_HEADER];
  let authorized: boolean;
  try {
    authorized = await config.authorize(Array.isArray(header) ? header[0] : header);
  } catch {
    return respond(res, 403);
  }
  if (!authorized) return respond(res, 403);
  const raw = await readBody(req);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return respond(res, 400);
  }
  const event = parseAgentEvent(parsed);
  if (event === null) return respond(res, 400);
  try {
    await config.onAgentEvent(event);
  } catch {
    return respond(res, 500);
  }
  return respond(res, 200);
};

export const createAgentEventsListener = (config: AgentEventsListenerConfig): AgentEventsListener => {
  const server: Server = createServer((req, res) => {
    void handleRequest(config, req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else respond(res, 500);
    });
  });

  return {
    start: () =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(config.port, () => {
          const address = server.address();
          resolve(address === null || typeof address === "string" ? config.port : address.port);
        });
      }),
    stop: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
};
