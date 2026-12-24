/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, boundedString, unboundedString, lazySchema } from '@kbn/zod/v4';
import { BooleanFromString } from '@kbn/zod-helpers/v4';
import {
  type ConversationCreateRequest,
  type ConversationUpdateRequest,
  type Message,
  MessageRole,
  type ObservabilityAIAssistantScreenContextRequest,
  type StarterPrompt,
} from '../../common/types';

export const deanonymizationSchema = lazySchema(() =>
  z.object({
    start: z.number(),
    end: z.number(),
    entity: z.object({
      class_name: boundedString({ maxLength: 256 }),
      value: unboundedString({ reason: 'Deanonymized entity value may be arbitrarily long' }),
      mask: boundedString({ maxLength: 512 }),
    }),
  })
);

const messageRoleSchema = lazySchema(() =>
  z.enum([
    MessageRole.System,
    MessageRole.Assistant,
    MessageRole.Function,
    MessageRole.User,
    MessageRole.Elastic,
  ])
);

const functionCallTriggerSchema = lazySchema(() =>
  z.enum([MessageRole.Assistant, MessageRole.User, MessageRole.Elastic])
);

const functionCallSchema = lazySchema(() =>
  z.object({
    name: boundedString({ maxLength: 256 }),
    trigger: functionCallTriggerSchema,
    arguments: unboundedString({
      reason: 'Serialized function call arguments may be large',
    }).optional(),
  })
);

export const messageSchema: z.ZodType<Message, Message> = lazySchema(() =>
  z.object({
    '@timestamp': boundedString({ maxLength: 128 }),
    message: z.object({
      role: messageRoleSchema,
      content: unboundedString({
        reason: 'Chat message content may be arbitrarily large',
      }).optional(),
      name: boundedString({ maxLength: 256 }).optional(),
      event: boundedString({ maxLength: 256 }).optional(),
      data: unboundedString({
        reason: 'Serialized function response data may be large',
      }).optional(),
      function_call: functionCallSchema.optional(),
      deanonymizations: z.array(deanonymizationSchema).max(5000).optional(),
    }),
  })
);

export const publicMessageSchema: z.ZodType<
  Omit<Message, 'unredactions'>,
  Omit<Message, 'unredactions'>
> = lazySchema(() =>
  z.object({
    '@timestamp': boundedString({ maxLength: 128 }),
    message: z.object({
      role: messageRoleSchema,
      content: unboundedString({
        reason: 'Chat message content may be arbitrarily large',
      }).optional(),
      name: boundedString({ maxLength: 256 }).optional(),
      event: boundedString({ maxLength: 256 }).optional(),
      data: unboundedString({
        reason: 'Serialized function response data may be large',
      }).optional(),
      function_call: functionCallSchema.optional(),
    }),
  })
);

const tokenCountSchema = lazySchema(() =>
  z.object({
    prompt: z.number(),
    completion: z.number(),
    total: z.number(),
  })
);

export const assistantScopeSchema = lazySchema(() => z.enum(['observability', 'search', 'all']));

export const conversationCreateSchema = lazySchema(() =>
  z.object({
    '@timestamp': boundedString({ maxLength: 128 }),
    conversation: z.object({
      id: boundedString({ maxLength: 512 }).optional(),
      title: boundedString({ maxLength: 1024 }),
    }),
    messages: z.array(messageSchema).max(1000),
    labels: z.record(boundedString({ maxLength: 256 }), boundedString({ maxLength: 1024 })),
    numeric_labels: z.record(boundedString({ maxLength: 256 }), z.number()),
    public: BooleanFromString.default(false),
    systemMessage: unboundedString({
      reason: 'System prompt message may be arbitrarily large',
    }).optional(),
    archived: BooleanFromString.optional(),
  })
) satisfies z.ZodType<ConversationCreateRequest, unknown>;

export const conversationUpdateSchema = lazySchema(() =>
  conversationCreateSchema.extend({
    conversation: z.object({
      id: boundedString({ maxLength: 512 }),
      title: boundedString({ maxLength: 1024 }),
      token_count: tokenCountSchema.optional(), // deprecated, but kept for backwards compatibility
    }),
  })
) satisfies z.ZodType<ConversationUpdateRequest, unknown>;

export const functionSchema = lazySchema(() =>
  z.object({
    name: boundedString({ maxLength: 256 }),
    description: unboundedString({ reason: 'Function description may be arbitrarily long' }),
    parameters: z.any().optional(),
  })
);

export const starterPromptSchema: z.ZodType<StarterPrompt, StarterPrompt> = lazySchema(() =>
  z.object({
    title: boundedString({ maxLength: 512 }),
    prompt: unboundedString({ reason: 'Starter prompt text may be arbitrarily long' }),
    icon: z.any(),
    scopes: z.array(assistantScopeSchema).max(20).optional(),
  })
);

export const screenContextSchema: z.ZodType<
  ObservabilityAIAssistantScreenContextRequest,
  ObservabilityAIAssistantScreenContextRequest
> = lazySchema(() =>
  z.object({
    description: unboundedString({
      reason: 'Screen context description may be arbitrarily long',
    }).optional(),
    data: z
      .array(
        z.object({
          name: boundedString({ maxLength: 256 }),
          description: unboundedString({
            reason: 'Screen context data description may be arbitrarily long',
          }),
          value: z.any(),
        })
      )
      .max(200)
      .optional(),
    actions: z.array(functionSchema).max(200).optional(),
    screenDescription: unboundedString({
      reason: 'Screen description may be arbitrarily long',
    }).optional(),
    starterPrompts: z.array(starterPromptSchema).max(100).optional(),
  })
);
