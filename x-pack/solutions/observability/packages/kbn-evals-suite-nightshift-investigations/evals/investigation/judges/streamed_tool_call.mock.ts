/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { ChatCompletionEventType } from '@kbn/inference-common';

/** A streamed prompt response whose final message calls the forced tool with `args`. */
export const streamedToolCall = <TArgs>(args: TArgs) =>
  of(
    { type: ChatCompletionEventType.ChatCompletionChunk, content: '', tool_calls: [] },
    {
      type: ChatCompletionEventType.ChatCompletionMessage,
      content: '',
      toolCalls: [{ function: { arguments: args } }],
    }
  );
