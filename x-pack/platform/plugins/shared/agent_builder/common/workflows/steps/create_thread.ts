/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { i18n } from '@kbn/i18n';
import {
  CONVERSATION_ID_MAX_LENGTH,
  CONVERSATION_TITLE_MAX_LENGTH,
} from '@kbn/agent-builder-common';

export const CreateThreadStepTypeId = 'ai.conversation.create_thread';

const InputSchema = lazySchema(() =>
  z.object({
    parent_conversation_id: z.string().min(1).max(CONVERSATION_ID_MAX_LENGTH).meta({
      description: 'The ID of the conversation to create the thread from. It cannot be a thread.',
    }),
    thread_id: z.string().uuid().max(CONVERSATION_ID_MAX_LENGTH).optional().meta({
      description: 'Optional client-supplied UUID for the thread. Server-generated if omitted.',
    }),
    cut_event_id: z.string().min(1).max(CONVERSATION_ID_MAX_LENGTH).optional().meta({
      description:
        'The ID of the last event the thread copies from its parent: a user message or the end of an agent response. Defaults to the last such event of the parent.',
    }),
    title: z.string().min(1).max(CONVERSATION_TITLE_MAX_LENGTH).optional().meta({
      description: 'Title for the thread. Generated on its first run if omitted.',
    }),
  })
);

const OutputSchema = lazySchema(() =>
  z.object({
    thread_id: z.string().meta({
      description:
        'The ID of the newly created thread. Pass it as `conversation_id` to later steps.',
    }),
    parent_conversation_id: z
      .string()
      .meta({ description: 'The ID of the conversation the thread was created from.' }),
  })
);

export type CreateThreadInputSchema = typeof InputSchema;
type CreateThreadOutputSchema = typeof OutputSchema;

export const createThreadStepCommonDefinition: CommonStepDefinition<
  CreateThreadInputSchema,
  CreateThreadOutputSchema
> = {
  id: CreateThreadStepTypeId,
  category: StepCategory.Ai,
  label: i18n.translate('xpack.agentBuilder.workflowSteps.createThread.label', {
    defaultMessage: 'Create thread',
  }),
  description: i18n.translate('xpack.agentBuilder.workflowSteps.createThread.description', {
    defaultMessage:
      'Creates a thread from an existing agent conversation without running the agent.',
  }),
  documentation: {
    details: i18n.translate('xpack.agentBuilder.workflowSteps.createThread.documentation.details', {
      defaultMessage:
        'Creates a thread from an existing conversation. The thread starts with a copy of the parent conversation up to `cut_event_id`, or up to its last message when omitted, and uses the same agent. The step does not run the agent: pass the returned `thread_id` as `conversation_id` to a later `ai.agent` or `ai.conversation.add_user_message` step. The step fails when the parent is itself a thread, when the caller cannot access the parent, or when the threads setting is off.',
    }),
    examples: [
      `## Create a thread from a conversation
\`\`\`yaml
- name: create_thread
  type: ${CreateThreadStepTypeId}
  with:
    parent_conversation_id: "{{ inputs.conversation_id }}"
    title: "Root cause analysis"
\`\`\``,
      `## Create a thread, then run the agent in it
\`\`\`yaml
- name: create_thread
  type: ${CreateThreadStepTypeId}
  with:
    parent_conversation_id: "{{ inputs.conversation_id }}"

- name: investigate
  type: ai.agent
  with:
    conversation_id: "{{ steps.create_thread.output.thread_id }}"
    message: "Investigate the failed deployment discussed above"
\`\`\``,
      `## Start the thread at an earlier point of the conversation
\`\`\`yaml
- name: create_thread
  type: ${CreateThreadStepTypeId}
  with:
    parent_conversation_id: "{{ inputs.conversation_id }}"
    cut_event_id: "{{ inputs.event_id }}"
\`\`\``,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
};
