/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { ToolSchema } from '@modelcontextprotocol/sdk/types.js';

const { outputSchema: OutputSchema } = ToolSchema.shape;

const withoutRejectedOutputSchemas = (
  message: JSONRPCMessage,
  onDropped: (toolName: unknown) => void
): JSONRPCMessage => {
  if (!('result' in message)) {
    return message;
  }
  const { tools } = message.result;
  if (!Array.isArray(tools)) {
    return message;
  }
  return {
    ...message,
    result: {
      ...message.result,
      tools: tools.map((tool: unknown) => {
        if (
          typeof tool !== 'object' ||
          tool === null ||
          !('outputSchema' in tool) ||
          OutputSchema.safeParse(tool.outputSchema).success
        ) {
          return tool;
        }
        const { outputSchema, ...rest } = tool;
        onDropped('name' in rest ? rest.name : undefined);
        return rest;
      }),
    },
  };
};

/**
 * Wraps a transport so tools whose `outputSchema` the SDK rejects, such as the arrays GitHub's
 * server declares, are listed without it instead of failing the whole `tools/list`.
 */
export const withoutRejectedOutputSchemasTransport = (
  transport: Transport,
  onDropped: (toolName: unknown) => void
): Transport => {
  const wrapped: Transport = {
    start: () => transport.start(),
    send: (message, options) => transport.send(message, options),
    close: () => transport.close(),
    get sessionId() {
      return transport.sessionId;
    },
    setProtocolVersion: (version) => transport.setProtocolVersion?.(version),
  };
  transport.onmessage = (message, extra) =>
    wrapped.onmessage?.(withoutRejectedOutputSchemas(message, onDropped), extra);
  transport.onclose = () => wrapped.onclose?.();
  transport.onerror = (error) => wrapped.onerror?.(error);
  return wrapped;
};
