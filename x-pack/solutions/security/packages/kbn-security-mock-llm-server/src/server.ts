/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ToolingLog } from '@kbn/tooling-log';

import type { LatencyConfig } from './latency';
import { sampleLatencyMs, splitStreamDelay } from './latency';
import { buildCompletionBody, buildStreamChunks, getUsage } from './openai_wire';
import { getRequestKey, planResponse } from './plan_response';
import { createRandomSource, deriveSeed } from './random';
import type {
  ChatCompletionRequest,
  JsonValue,
  PlannedResponse,
  PlannedResponseKind,
} from './types';

const DEFAULT_MAX_BODY_BYTES = 50 * 1024 * 1024;
const MAX_RECENT_REQUESTS = 10;
// The newest request is kept even when it alone is larger.
const MAX_RECENT_REQUEST_BYTES = 5 * 1024 * 1024;

export interface MockLlmServerOptions {
  port?: number;
  host?: string;
  latency?: LatencyConfig;
  /** Share of completion requests, from 0 to 1, answered with one of `errorStatuses`. */
  errorRate?: number;
  errorStatuses?: readonly number[];
  /** Requests above this many in flight get a 429, like a saturated provider. */
  maxConcurrent?: number;
  /** Larger request bodies get a 413. Memory use grows with this limit times the requests in flight. */
  maxBodyBytes?: number;
  /** When set, requests must send it as `Authorization: Bearer <key>` or `api-key: <key>`. */
  apiKey?: string;
  seed?: number;
  log?: ToolingLog;
}

export interface MockLlmStats {
  startedAt: string;
  requests: number;
  inFlight: number;
  maxInFlight: number;
  errors: number;
  rejectedOverCapacity: number;
  byKind: Record<PlannedResponseKind, number>;
  byTool: Record<string, number>;
  byModel: Record<string, number>;
  promptTokens: number;
  completionTokens: number;
}

export interface RecentRequest {
  receivedAt: string;
  request: ChatCompletionRequest;
  response: PlannedResponse;
}

export interface MockLlmServer {
  /** Base URL, without a trailing slash. Completions are served at `<url>/v1/chat/completions`. */
  url: string;
  stats: () => MockLlmStats;
  /** The last completion requests and the answers planned for them, newest first. */
  recentRequests: () => RecentRequest[];
  resetStats: () => void;
  close: () => Promise<void>;
}

const createStats = (): MockLlmStats => ({
  startedAt: new Date().toISOString(),
  requests: 0,
  inFlight: 0,
  maxInFlight: 0,
  errors: 0,
  rejectedOverCapacity: 0,
  byKind: { text: 0, tool_call: 0, attack_discovery: 0 },
  byTool: {},
  byModel: {},
  promptTokens: 0,
  completionTokens: 0,
});

const increment = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

const sendJson = (
  res: http.ServerResponse,
  status: number,
  body: JsonValue | MockLlmStats | RecentRequest[],
  headers: Record<string, string> = {}
) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

const sendError = (
  res: http.ServerResponse,
  status: number,
  message: string,
  headers: Record<string, string> = {}
) =>
  sendJson(
    res,
    status,
    { error: { message, type: status === 429 ? 'rate_limit_exceeded' : 'mock_error', code: null } },
    headers
  );

class RequestTooLargeError extends Error {}

const readBody = async (
  req: http.IncomingMessage,
  maxBytes: number
): Promise<{ body: string; bytes: number }> => {
  const chunks: Buffer[] = [];
  let bytes = 0;
  // Reads on past the limit without buffering: leaving the loop early destroys the request, and the
  // client would get a connection reset instead of the 413.
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes <= maxBytes) {
      chunks.push(chunk);
    }
  }
  if (bytes > maxBytes) {
    throw new RequestTooLargeError(`Request body is larger than ${maxBytes} bytes`);
  }
  return { body: Buffer.concat(chunks).toString('utf8'), bytes };
};

const isChatCompletionRequest = (value: unknown): value is ChatCompletionRequest =>
  typeof value === 'object' &&
  value !== null &&
  Array.isArray((value as { messages?: unknown }).messages);

// The length check leaks only the key's length; the comparison itself is constant time.
const matchesKey = (candidate: string | string[] | undefined, expected: Buffer): boolean => {
  if (typeof candidate !== 'string') {
    return false;
  }
  const actual = Buffer.from(candidate);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

const isAuthorized = (req: http.IncomingMessage, apiKey: string | undefined): boolean => {
  if (!apiKey) {
    return true;
  }
  const expected = Buffer.from(apiKey);
  const { authorization, 'api-key': headerKey } = req.headers;
  const bearer = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined;
  return matchesKey(bearer, expected) || matchesKey(headerKey, expected);
};

/** Starts an OpenAI-compatible chat completions server that answers instantly or with a configured delay. */
export const createMockLlmServer = async ({
  port = 0,
  host = '127.0.0.1',
  latency = { p50Ms: 0, p95Ms: 0 },
  errorRate = 0,
  errorStatuses = [429, 500],
  maxConcurrent,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
  apiKey,
  seed,
  log,
}: MockLlmServerOptions = {}): Promise<MockLlmServer> => {
  const random = createRandomSource(seed);
  // With a seed, a request's answer and delay depend only on the seed and the request, not on the
  // order requests arrive in, so the same alert gets the same verdict and delay in every run.
  const randomFor = (request: ChatCompletionRequest) =>
    seed === undefined ? random : createRandomSource(deriveSeed(seed, getRequestKey(request)));
  let stats = createStats();
  let recentRequests: Array<RecentRequest & { bytes: number }> = [];
  let responseCount = 0;
  const shutdown = new AbortController();

  // Requests still in flight decrement `inFlight` when they finish, so a reset keeps their count.
  const resetStats = () => {
    stats = { ...createStats(), inFlight: stats.inFlight, maxInFlight: stats.inFlight };
    recentRequests = [];
  };

  /** Resolves false when the client disconnects or the server closes first. */
  const wait = async (ms: number, signal: AbortSignal): Promise<boolean> => {
    try {
      await sleep(ms, undefined, { signal });
      return true;
    } catch {
      return false;
    }
  };

  const remember = (entry: RecentRequest & { bytes: number }) => {
    let total = 0;
    recentRequests = [entry, ...recentRequests]
      .slice(0, MAX_RECENT_REQUESTS)
      .filter(({ bytes }, index) => {
        total += bytes;
        return index === 0 || total <= MAX_RECENT_REQUEST_BYTES;
      });
  };

  const handleCompletion = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const disconnected = new AbortController();
    res.on('close', () => disconnected.abort());
    const signal = AbortSignal.any([shutdown.signal, disconnected.signal]);

    const { body, bytes } = await readBody(req, maxBodyBytes);
    const request: unknown = JSON.parse(body);
    if (!isChatCompletionRequest(request)) {
      sendError(res, 400, 'Expected an OpenAI chat completion request with `messages`');
      return;
    }

    // Injected errors keep drawing from the shared source, so a retry of the same request can succeed.
    if (errorRate > 0 && random() < errorRate) {
      stats.errors++;
      const status = errorStatuses[Math.floor(random() * errorStatuses.length)];
      sendError(res, status, `Injected ${status} from the mock LLM server`, { 'retry-after': '1' });
      return;
    }

    const requestRandom = randomFor(request);
    const planned = planResponse(request, requestRandom);
    remember({ receivedAt: new Date().toISOString(), request, response: planned, bytes });
    const usage = getUsage(request, planned);
    const model = request.model ?? 'mock-llm';
    const meta = { id: `mock-${++responseCount}`, model, created: Math.floor(Date.now() / 1000) };

    // Answers the client never received are not counted, like a provider that bills on delivery.
    const countDelivered = () => {
      stats.byKind[planned.kind]++;
      if (planned.kind === 'tool_call') {
        increment(stats.byTool, planned.name);
      }
      increment(stats.byModel, model);
      stats.promptTokens += usage.prompt_tokens;
      stats.completionTokens += usage.completion_tokens;
    };

    const delayMs = sampleLatencyMs(latency, requestRandom);
    log?.debug(
      `${planned.kind}${planned.kind === 'tool_call' ? ` ${planned.name}` : ''} model=${model} ` +
        `stream=${Boolean(request.stream)} tokens=${usage.total_tokens} delay=${delayMs}ms`
    );

    if (!request.stream) {
      if (await wait(delayMs, signal)) {
        sendJson(res, 200, buildCompletionBody(meta, planned, usage));
        countDelivered();
      }
      return;
    }

    const chunks = buildStreamChunks(meta, planned, usage);
    const { firstChunkDelayMs, chunkDelayMs } = splitStreamDelay(delayMs, chunks.length);

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    if (!(await wait(firstChunkDelayMs, signal))) {
      return;
    }
    for (const [index, chunk] of chunks.entries()) {
      if (signal.aborted) {
        return;
      }
      if (index > 0 && chunkDelayMs > 0 && !(await wait(chunkDelayMs, signal))) {
        return;
      }
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }
    res.end('data: [DONE]\n\n');
    countDelivered();
  };

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { status: 'ok' });
      return;
    }
    // Everything but the health check needs the key: recent requests hold the prompts.
    if (!isAuthorized(req, apiKey)) {
      sendError(res, 401, 'Invalid API key');
      return;
    }
    if (req.method === 'GET' && pathname === '/_mock/stats') {
      sendJson(res, 200, stats);
      return;
    }
    if (req.method === 'GET' && pathname === '/_mock/requests') {
      sendJson(res, 200, recentRequests);
      return;
    }
    if (req.method === 'POST' && pathname === '/_mock/reset') {
      resetStats();
      sendJson(res, 200, { reset: true });
      return;
    }
    // Matches `/v1/chat/completions` and provider-prefixed paths such as Azure deployments.
    if (req.method !== 'POST' || !pathname.endsWith('/chat/completions')) {
      sendError(res, 404, `No mock route for ${req.method} ${pathname}`);
      return;
    }

    stats.requests++;
    if (maxConcurrent !== undefined && stats.inFlight >= maxConcurrent) {
      stats.rejectedOverCapacity++;
      sendError(res, 429, `More than ${maxConcurrent} concurrent requests`, { 'retry-after': '1' });
      return;
    }

    stats.inFlight++;
    stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
    try {
      await handleCompletion(req, res);
    } finally {
      stats.inFlight--;
    }
  };

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error: Error) => {
      const status =
        error instanceof RequestTooLargeError ? 413 : error instanceof SyntaxError ? 400 : 500;
      log?.warning(`Failed to answer ${req.method} ${req.url}: ${error.message}`);
      if (res.headersSent) {
        res.destroy(error);
      } else {
        sendError(res, status, error.message);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;
  const urlHost = address.family === 'IPv6' ? `[${address.address}]` : address.address;

  return {
    url: `http://${urlHost}:${address.port}`,
    stats: () => structuredClone(stats),
    recentRequests: () =>
      structuredClone(recentRequests.map(({ bytes: _bytes, ...entry }) => entry)),
    resetStats,
    close: async () => {
      shutdown.abort();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    },
  };
};
