/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface ServerSentEvent {
  event: string;
  data: unknown;
}

const parseData = (lines: string[]): unknown => {
  const raw = lines.join('\n');
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

const toEvent = (block: string): ServerSentEvent | undefined => {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    // Lines starting with ':' are comments, such as keep-alives.
    if (line.startsWith(':') || line.length === 0) continue;
    const separator = line.indexOf(':');
    const field = separator === -1 ? line : line.slice(0, separator);
    const value = separator === -1 ? '' : line.slice(separator + 1).replace(/^ /, '');
    if (field === 'event') {
      event = value;
    } else if (field === 'data') {
      dataLines.push(value);
    }
  }
  return dataLines.length > 0 ? { event, data: parseData(dataLines) } : undefined;
};

/** Reads server-sent events from a byte or text stream, such as a fetch response body. */
export async function* readServerSentEvents(
  stream: AsyncIterable<Uint8Array | string>
): AsyncGenerator<ServerSentEvent> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of stream) {
    buffer += (typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })).replace(
      /\r\n?/g,
      '\n'
    );
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const event = toEvent(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 2);
      if (event) yield event;
      boundary = buffer.indexOf('\n\n');
    }
  }
  const last = toEvent(buffer + decoder.decode());
  if (last) yield last;
}
