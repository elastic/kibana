/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import http from 'node:http';
import type { MockLlmServer, MockLlmServerOptions } from './server';
import { createMockLlmServer } from './server';
import type { ChatCompletionRequest } from './types';

const forcedToolRequest: ChatCompletionRequest = {
  model: 'mock-frontier',
  messages: [
    { role: 'system', content: 'Classify each alert.' },
    { role: 'user', content: '<alert id="a1">\n...\n</alert>\n<alert id="a2">\n...\n</alert>' },
  ],
  tools: [
    {
      type: 'function',
      function: {
        name: 'extract_structured_response',
        parameters: {
          type: 'object',
          properties: {
            response: {
              type: 'object',
              properties: {
                verdicts: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      classification: {
                        type: 'string',
                        enum: ['false_positive', 'true_positive', 'inconclusive'],
                      },
                    },
                    required: ['id', 'classification'],
                  },
                },
              },
              required: ['verdicts'],
            },
          },
          required: ['response'],
        },
      },
    },
  ],
  tool_choice: 'required',
};

interface StreamChunk {
  object: string;
  choices: Array<{
    delta: {
      content?: string;
      tool_calls?: Array<{ function: { name?: string; arguments?: string } }>;
    };
    finish_reason: string | null;
  }>;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

describe('createMockLlmServer', () => {
  const servers: MockLlmServer[] = [];

  const start = async (options: MockLlmServerOptions = {}) => {
    const server = await createMockLlmServer({ seed: 1, ...options });
    servers.push(server);
    return server;
  };

  const post = (
    { url }: MockLlmServer,
    body: ChatCompletionRequest,
    headers: Record<string, string> = {}
  ) =>
    fetch(`${url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  it('answers a non-streaming forced tool call with arguments and usage', async () => {
    const mock = await start();

    const response = await post(mock, forcedToolRequest);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.choices[0].finish_reason).toBe('tool_calls');
    const [toolCall] = body.choices[0].message.tool_calls;
    expect(toolCall.function.name).toBe('extract_structured_response');
    expect(JSON.parse(toolCall.function.arguments)).toEqual({
      response: {
        verdicts: [
          { id: 'a1', classification: expect.any(String) },
          { id: 'a2', classification: expect.any(String) },
        ],
      },
    });
    expect(body.usage).toEqual({
      prompt_tokens: expect.any(Number),
      completion_tokens: expect.any(Number),
      total_tokens: body.usage.prompt_tokens + body.usage.completion_tokens,
    });
  });

  it('streams a tool call ending with a usage chunk and [DONE]', async () => {
    const mock = await start();

    const response = await post(mock, { ...forcedToolRequest, stream: true });
    const events = (await response.text())
      .split('\n\n')
      .filter(Boolean)
      .map((event) => event.replace(/^data: /, ''));

    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(events.at(-1)).toBe('[DONE]');

    const chunks: StreamChunk[] = events.slice(0, -1).map((event) => JSON.parse(event));
    expect(chunks.every(({ object }) => object === 'chat.completion.chunk')).toBe(true);

    const usageChunk = chunks.at(-1);
    expect(usageChunk?.choices).toEqual([]);
    expect(usageChunk?.usage?.total_tokens).toBeGreaterThan(0);

    const toolCallDeltas = chunks.flatMap(({ choices }) =>
      choices.flatMap(({ delta }) => delta.tool_calls ?? [])
    );
    const name = toolCallDeltas.find(({ function: fn }) => fn.name)?.function.name;
    const args = toolCallDeltas.map(({ function: fn }) => fn.arguments ?? '').join('');
    expect(name).toBe('extract_structured_response');
    expect(JSON.parse(args).response.verdicts).toHaveLength(2);
    expect(chunks.some(({ choices }) => choices[0]?.finish_reason === 'tool_calls')).toBe(true);
  });

  it('counts requests, tools and tokens in the stats', async () => {
    const mock = await start();

    await post(mock, forcedToolRequest);
    await post(mock, { messages: [{ role: 'user', content: 'Hello' }] });
    const stats = await (await fetch(`${mock.url}/_mock/stats`)).json();

    expect(stats).toMatchObject({
      requests: 2,
      inFlight: 0,
      byKind: { text: 1, tool_call: 1, attack_discovery: 0 },
      byTool: { extract_structured_response: 1 },
      byModel: { 'mock-frontier': 1, 'mock-llm': 1 },
    });
    expect(stats.promptTokens).toBeGreaterThan(0);

    const recent = await (await fetch(`${mock.url}/_mock/requests`)).json();
    expect(recent.map(({ response }: { response: { kind: string } }) => response.kind)).toEqual([
      'text',
      'tool_call',
    ]);

    mock.resetStats();
    expect(mock.stats().requests).toBe(0);
    expect(mock.recentRequests()).toEqual([]);
  });

  it('requires the API key when one is configured', async () => {
    const mock = await start({ apiKey: 'secret' });

    expect((await post(mock, forcedToolRequest)).status).toBe(401);
    expect((await post(mock, forcedToolRequest, { authorization: 'Bearer secret' })).status).toBe(
      200
    );
    expect((await post(mock, forcedToolRequest, { 'api-key': 'secret' })).status).toBe(200);
    expect((await post(mock, forcedToolRequest, { authorization: 'Bearer secre' })).status).toBe(
      401
    );
  });

  it('requires the API key for every route but the health check', async () => {
    const mock = await start({ apiKey: 'secret' });

    expect((await fetch(`${mock.url}/health`)).status).toBe(200);
    for (const [method, path] of [
      ['GET', '/_mock/stats'],
      ['GET', '/_mock/requests'],
      ['POST', '/_mock/reset'],
    ]) {
      expect((await fetch(`${mock.url}${path}`, { method })).status).toBe(401);
    }
    const stats = await fetch(`${mock.url}/_mock/stats`, {
      headers: { authorization: 'Bearer secret' },
    });
    expect(stats.status).toBe(200);
  });

  it('gives a request the same answer under one seed, whatever came before it', async () => {
    const answer = async (mock: MockLlmServer) =>
      (await (await post(mock, forcedToolRequest)).json()).choices[0].message.tool_calls[0].function
        .arguments;
    const otherRequest: ChatCompletionRequest = {
      ...forcedToolRequest,
      messages: [{ role: 'user', content: '<alert id="b1">\n...\n</alert>' }],
    };

    const fresh = await start({ seed: 7 });
    const busy = await start({ seed: 7 });
    for (let i = 0; i < 5; i++) {
      await post(busy, otherRequest);
    }
    const answers = new Set<string>();
    for (let seed = 0; seed < 10; seed++) {
      answers.add(await answer(await start({ seed })));
    }

    expect(await answer(busy)).toBe(await answer(fresh));
    expect(answers.size).toBeGreaterThan(1);
  });

  it('injects errors at the configured rate', async () => {
    const mock = await start({ errorRate: 1, errorStatuses: [429] });

    const response = await post(mock, forcedToolRequest);

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('1');
    expect(mock.stats().errors).toBe(1);
  });

  it('rejects requests over the concurrency limit with a 429', async () => {
    const mock = await start({ maxConcurrent: 1, latency: { p50Ms: 200, p95Ms: 200 } });

    const statuses = await Promise.all([
      post(mock, forcedToolRequest).then(({ status }) => status),
      post(mock, forcedToolRequest).then(({ status }) => status),
    ]);

    expect(statuses.sort()).toEqual([200, 429]);
    expect(mock.stats()).toMatchObject({ maxInFlight: 1, rejectedOverCapacity: 1 });
  });

  it('keeps the in-flight count when stats are reset mid-request', async () => {
    const mock = await start({ maxConcurrent: 1, latency: { p50Ms: 200, p95Ms: 200 } });

    const pending = post(mock, forcedToolRequest);
    await new Promise((resolve) => setTimeout(resolve, 50));
    mock.resetStats();
    expect(mock.stats().inFlight).toBe(1);
    expect((await post(mock, forcedToolRequest)).status).toBe(429);

    await pending;
    expect(mock.stats().inFlight).toBe(0);
  });

  it('closes without waiting for pending response delays', async () => {
    const mock = await createMockLlmServer({ latency: { p50Ms: 60_000, p95Ms: 60_000 } });

    const pending = post(mock, forcedToolRequest).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mock.stats().inFlight).toBe(1);

    await mock.close();
    await pending;
    await new Promise((resolve) => setImmediate(resolve));

    expect(mock.stats().inFlight).toBe(0);
  });

  it('frees the slot and counts nothing when the client disconnects during the delay', async () => {
    const mock = await start({ latency: { p50Ms: 60_000, p95Ms: 60_000 } });
    const controller = new AbortController();

    const pending = fetch(`${mock.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(forcedToolRequest),
      signal: controller.signal,
    }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mock.stats().inFlight).toBe(1);

    controller.abort();
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mock.stats()).toMatchObject({
      requests: 1,
      inFlight: 0,
      byKind: { text: 0, tool_call: 0, attack_discovery: 0 },
      promptTokens: 0,
      completionTokens: 0,
    });
  });

  it('rejects request bodies over the configured limit with a 413', async () => {
    const mock = await start({ maxBodyBytes: 1024 });

    const response = await post(mock, {
      messages: [{ role: 'user', content: 'x'.repeat(2048) }],
    });

    expect(response.status).toBe(413);
  });

  it('keeps the connection usable after answering a 413', async () => {
    const mock = await start({ maxBodyBytes: 1024 });
    const { port } = new URL(mock.url);
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });

    const send = (contentLength: number) =>
      new Promise<number | string>((resolve) => {
        const body = JSON.stringify({
          messages: [{ role: 'user', content: 'x'.repeat(contentLength) }],
        });
        const req = http.request(
          {
            agent,
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: '/v1/chat/completions',
            headers: {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(body),
            },
          },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode ?? 0));
          }
        );
        req.on('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message));
        req.end(body);
      });

    const statuses = [await send(1024 * 1024), await send(20 * 1024 * 1024)];
    agent.destroy();

    expect(statuses).toEqual([413, 413]);
  });

  it('keeps recent requests within the size budget, always keeping the newest', async () => {
    const mock = await start();
    const large = (label: string): ChatCompletionRequest => ({
      messages: [{ role: 'user', content: `${label}${'x'.repeat(3 * 1024 * 1024)}` }],
    });

    await post(mock, large('first'));
    await post(mock, large('second'));
    await post(mock, { messages: [{ role: 'user', content: 'small' }] });

    const contents = mock.recentRequests().map(({ request }) => {
      const content = request.messages[0].content;
      return typeof content === 'string' ? content.slice(0, 6) : content;
    });
    expect(contents).toEqual(['small', 'second']);
  });

  it('returns 400 for malformed requests and 404 for unknown routes', async () => {
    const mock = await start();

    const malformed = await fetch(`${mock.url}/v1/chat/completions`, {
      method: 'POST',
      body: '{not json',
    });
    const unknown = await fetch(`${mock.url}/v1/embeddings`, { method: 'POST', body: '{}' });

    expect(malformed.status).toBe(400);
    expect(unknown.status).toBe(404);
  });
});
