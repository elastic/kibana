/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import http from 'http';
import type { AddressInfo } from 'net';
import {
  createOpenAiChunk,
  createOpenAIResponse,
  createToolCallMessage,
  type ToolMessage,
} from '@kbn/ftr-llm-proxy';
import type { ApiServicesFixture } from '@kbn/scout-security';

export type Classification = 'true_positive' | 'false_positive' | 'inconclusive';

export interface MockVerdict {
  id: string;
  classification: Classification;
  confidence_score: number;
  rationale?: string;
  contributing_factors?: string[];
}

/** What the mocked model answers to one call. */
interface VerdictsReply {
  kind: 'verdicts';
  verdicts: MockVerdict[];
  batchSummary?: string;
}

export type MockReply =
  /** A structured reply with the given verdicts, as the model would return them. */
  | VerdictsReply
  /** The model provider fails with an HTTP status. */
  | { kind: 'error'; statusCode: number; message: string };

/** The alert ids that one model call asks about, in prompt order. */
export type ReplyBuilder = (requestAlertIds: string[]) => MockReply;

/** A call is answered with a fixed reply or with one built from the alert ids in the prompt. */
export type MockReplyOrBuilder = MockReply | ReplyBuilder;

/** One model call, as the workflow made it. */
export interface RecordedModelCall {
  alertIds: string[];
}

export interface MockModel {
  connectorId: string;
  /** Answers the next model calls in order, one reply per call. */
  queueReplies: (replies: MockReplyOrBuilder[]) => void;
  /** The model calls received since the last reset. */
  calls: () => RecordedModelCall[];
  /** Number of queued replies that no call used. */
  unusedReplies: () => number;
  /** Number of calls that arrived with no reply queued. */
  unexpectedCalls: () => number;
  /** Forgets queued replies and recorded calls. */
  reset: () => void;
  stop: () => Promise<void>;
}

const STRUCTURED_OUTPUT_TOOL = 'extract_structured_response';
const TEMPLATE_ALERT_ID = '...';
const ALERT_ID_IN_PROMPT = /<alert id="([^"]+)"/g;

const messageText = (content: unknown): string => {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'object' && part && 'text' in part ? String(part.text) : ''))
      .join('\n');
  }
  return '';
};

/** Reads the alert ids out of the prompt the workflow built (one `<alert id="...">` block each). */
export const readAlertIdsFromPrompt = (messages: Array<{ content?: unknown }>): string[] =>
  messages.flatMap(({ content }) =>
    [...messageText(content).matchAll(ALERT_ID_IN_PROMPT)]
      .map(([, id]) => id)
      // The prompt template shows the format as `<alert id="...">`; that is not an alert.
      .filter((id) => id !== TEMPLATE_ALERT_ID)
  );

const toMessage = (reply: MockReply, toolName: string): ToolMessage =>
  createToolCallMessage(toolName, {
    response: {
      verdicts: (reply as VerdictsReply).verdicts.map((verdict) => ({
        rationale: 'mocked rationale',
        contributing_factors: ['mocked factor'],
        ...verdict,
      })),
      ...((reply as VerdictsReply).batchSummary === undefined
        ? {}
        : { batch_summary: (reply as VerdictsReply).batchSummary }),
    },
  });

interface ChatRequestBody {
  messages: Array<{ content?: unknown }>;
  tools?: Array<{ function: { name: string } }>;
  stream?: boolean;
}

const readBody = (request: http.IncomingMessage): Promise<ChatRequestBody> =>
  new Promise((resolve, reject) => {
    let data = '';
    request.on('data', (chunk) => {
      data += chunk.toString();
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(data));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });

const listen = (server: http.Server): Promise<string> =>
  new Promise((resolve) => {
    server.listen(0, 'localhost', () => {
      const { address, family, port } = server.address() as AddressInfo;
      const host = family === 'IPv6' ? `[${address}]` : address;
      resolve(`http://${host}:${port}`);
    });
  });

/**
 * Starts a fake model and registers it as an OpenAI-style `.gen-ai` connector. The alert analysis
 * workflow calls it through `ai.prompt`, so each reply is the forced tool call that carries the
 * structured output. The replies are queued, so a test states how many model calls it expects.
 * A call that arrives with no reply queued fails with HTTP 500 and is counted as unexpected.
 */
export const startMockModel = async ({
  apiServices,
  name,
}: {
  apiServices: ApiServicesFixture;
  name: string;
}): Promise<MockModel> => {
  let queue: MockReplyOrBuilder[] = [];
  let received: RecordedModelCall[] = [];
  let unexpected = 0;

  const server = http.createServer(async (request, response) => {
    const body = await readBody(request);
    const alertIds = readAlertIdsFromPrompt(body.messages);
    received.push({ alertIds });

    const next = queue.shift();
    if (!next) {
      unexpected++;
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'No mocked reply queued' } }));
      return;
    }
    const reply = typeof next === 'function' ? next(alertIds) : next;
    if (reply.kind === 'error') {
      response.writeHead(reply.statusCode, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: reply.message } }));
      return;
    }

    const message = toMessage(reply, body.tools?.[0]?.function.name ?? STRUCTURED_OUTPUT_TOOL);
    if (body.stream) {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(`data: ${JSON.stringify(createOpenAiChunk(message))}\n\n`);
      response.write('data: [DONE]\n\n');
      response.end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(createOpenAIResponse(message)));
  });
  const apiUrl = await listen(server);

  const connector = await apiServices.alerting.connectors.create({
    name,
    connectorTypeId: '.gen-ai',
    config: {
      apiProvider: 'OpenAI',
      apiUrl,
      defaultModel: 'gpt-4',
    },
    secrets: { apiKey: 'test-api-key' },
  });

  return {
    connectorId: connector.id,
    queueReplies: (replies) => {
      queue = [...queue, ...replies];
    },
    calls: () => [...received],
    unusedReplies: () => queue.length,
    unexpectedCalls: () => unexpected,
    reset: () => {
      queue = [];
      received = [];
      unexpected = 0;
    },
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await apiServices.alerting.connectors.delete(connector.id);
    },
  };
};

/** A reply that gives every alert in the prompt the same verdict. */
export const classifyAll =
  (classification: Classification, confidenceScore: number): ReplyBuilder =>
  (alertIds) => ({
    kind: 'verdicts',
    verdicts: alertIds.map((id) => ({
      id,
      classification,
      confidence_score: confidenceScore,
    })),
  });

/** A reply that answers each alert by its id, and leaves out alerts that the map does not name. */
export const classifyById =
  (byId: Record<string, { classification: Classification; confidence: number }>): ReplyBuilder =>
  (alertIds) => ({
    kind: 'verdicts',
    verdicts: alertIds.flatMap((id) =>
      byId[id]
        ? [
            {
              id,
              classification: byId[id].classification,
              confidence_score: byId[id].confidence,
            },
          ]
        : []
    ),
  });
