/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Directory in the sandbox workspace that holds one text file per past agent session. */
export const AGENT_SESSIONS_DIR = '/workspace/agent_sessions';

/** Catalog of the session files already written, so a round only writes what is new. */
export const AGENT_SESSIONS_INDEX_PATH = `${AGENT_SESSIONS_DIR}/.index.json`;

/** Largest session file written; later messages are dropped and a final line says so. */
export const MAX_SESSION_FILE_BYTES = 8 * 1024 * 1024;

export interface AgentSessionSpan {
  '@timestamp'?: string;
  name?: string;
  attributes?: Record<string, unknown>;
}

const ROLE_LABELS: Record<string, string> = { user: 'Human', assistant: 'AI', tool: 'Tool' };

const oneLine = (value: unknown): string =>
  (typeof value === 'string' ? value : JSON.stringify(value ?? '')).replace(/\s+/g, ' ').trim();

interface MessagePart {
  type?: string;
  content?: unknown;
  name?: string;
  arguments?: unknown;
  response?: unknown;
}

const asMessages = (value: unknown): Array<{ role?: string; parts?: MessagePart[] }> => {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const renderPart = ({ type, content, name, arguments: args, response }: MessagePart): string => {
  if (type === 'text') return oneLine(content);
  if (type === 'tool_call') return `tool_call ${name ?? ''} ${oneLine(args)}`.trim();
  if (type === 'tool_call_response') return oneLine(response ?? content);
  return '';
};

/**
 * The text of one session file. Line 1 is a header (`session: <trace id> | started: <timestamp>`).
 * Every following line is one message of the conversation, in order, as
 * `[AI|Human|Tool] Message: <text>`, so a match line number points at one message and the lines
 * around it are the messages before and after it. System prompts are left out. Each model call
 * repeats the whole conversation so far, so a message is written once, where it first appears.
 */
export const formatAgentSessionFile = ({
  traceId,
  spans,
}: {
  traceId: string;
  spans: ReadonlyArray<AgentSessionSpan>;
}): string => {
  const sorted = [...spans].sort((a, b) =>
    String(a['@timestamp'] ?? '').localeCompare(String(b['@timestamp'] ?? ''))
  );
  const lines = [`session: ${traceId} | started: ${sorted[0]?.['@timestamp'] ?? 'unknown'}`];
  const seen = new Set<string>();
  let bytes = lines[0].length;
  for (const span of sorted) {
    const attributes = span.attributes ?? {};
    const messages = [
      ...asMessages(attributes['gen_ai.input.messages']),
      ...asMessages(attributes['gen_ai.output.messages']),
    ];
    for (const { role, parts } of messages) {
      const label = role ? ROLE_LABELS[role] : undefined;
      if (!label) continue;
      for (const part of parts ?? []) {
        const text = renderPart(part);
        const line = `${label} Message: ${text}`;
        if (!text || seen.has(line)) continue;
        seen.add(line);
        bytes += line.length + 1;
        if (bytes > MAX_SESSION_FILE_BYTES) {
          lines.push('… more messages omitted (file size limit)');
          return `${lines.join('\n')}\n`;
        }
        lines.push(line);
      }
    }
  }
  return `${lines.join('\n')}\n`;
};

/** The `started` timestamp from a session file's header line. */
export const parseAgentSessionStarted = (header: string): string | undefined =>
  /\| started: (\S+)/.exec(header)?.[1];
