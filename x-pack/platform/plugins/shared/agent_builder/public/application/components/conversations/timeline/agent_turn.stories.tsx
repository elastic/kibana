/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { EventActorType } from '@kbn/agent-builder-common';
import {
  createDeliveredMessageStep,
  createInterimAnswerStep,
  createToolCallStep,
} from '@kbn/agent-builder-common/chat/conversation';
import { AgentBuilderStorybookProvider } from '../../../__storybook__/agent_builder_storybook_provider';
import { storyAgent } from '../../../__storybook__/agent_builder_services';
import { AgentTurn } from './agent_turn';
import {
  createCompletedTurnItem,
  createRunningTurnItem,
  createStreamingTurnItem,
  createAwaitingPromptTurnItem,
  createFailedTurnItem,
  createAbortedTurnItem,
} from './items/timeline_item.factory';
import { createExecutionTerminatedEvent } from './items/execution_terminated_event.factory';

const meta: Meta<typeof AgentTurn> = {
  title: 'Conversations/Timeline/Agent Turn',
  component: AgentTurn,
  decorators: [
    (Story) => (
      <AgentBuilderStorybookProvider conversationId="story-conversation-1">
        <div style={{ maxWidth: 600, padding: 24 }}>
          <Story />
        </div>
      </AgentBuilderStorybookProvider>
    ),
  ],
  args: {
    agent: storyAgent,
  },
};
export default meta;

type Story = StoryObj<typeof AgentTurn>;

export const Completed: Story = {
  args: {
    item: createCompletedTurnItem(),
  },
};

const interimAnswer = [
  'These are the top 5 hosts by log count:',
  '',
  '```esql',
  'FROM logs-*',
  '| STATS log_count = COUNT(*) BY host.name',
  '| SORT log_count DESC',
  '| LIMIT 5',
  '```',
].join('\n');

const finalAnswer = [
  'These are the top 5 hosts by log count in the last hour:',
  '',
  '```esql',
  'FROM logs-*',
  '| WHERE @timestamp >= NOW() - 1 hour',
  '| STATS log_count = COUNT(*) BY host.name',
  '| SORT log_count DESC',
  '| LIMIT 5',
  '```',
].join('\n');

const terminal = createExecutionTerminatedEvent();

// The user steered while the first answer was shown, so it stays as an interim answer above the
// steer, and the final answer comes last. Both answers have a code block.
export const InterimAnswer: Story = {
  args: {
    item: createCompletedTurnItem({
      steps: [
        createInterimAnswerStep({ message: interimAnswer }),
        createDeliveredMessageStep({
          event_id: 'steer-1',
          author: { type: EventActorType.user, id: 'user-1', username: 'elastic' },
          is_run_owner: true,
          message: 'Now do the same for the last hour.',
          delivered_at: '2026-09-03T11:17:45.000Z',
          cycle: 1,
          after_answer: true,
        }),
      ],
      terminal: {
        ...terminal,
        data: {
          ...terminal.data,
          outcome: { type: 'responded', response: { message: finalAnswer } },
        },
      },
    }),
  },
};

export const Running: Story = {
  args: {
    item: createRunningTurnItem(),
  },
};

export const Streaming: Story = {
  args: {
    item: createStreamingTurnItem(),
  },
};

export const AwaitingPrompt: Story = {
  args: {
    item: createAwaitingPromptTurnItem(),
  },
};

export const Failed: Story = {
  args: {
    item: createFailedTurnItem(),
  },
};

export const Aborted: Story = {
  args: {
    item: createAbortedTurnItem(),
  },
};

// A single tool call that never returned inside a stopped turn. Reads "running…" before the fix,
// "stopped" after.
export const AbortedWithStoppedToolCall: Story = {
  args: {
    item: createAbortedTurnItem({
      steps: [
        createToolCallStep({ tool_call_id: 'tc-1', tool_id: 'search', params: {}, results: [] }),
      ],
    }),
  },
};

// A group of tool calls in flight when the turn was stopped. Reads "N tools running…" before the
// fix, "N tools stopped" after.
export const AbortedWithStoppedToolCallGroup: Story = {
  args: {
    item: createAbortedTurnItem({
      steps: [
        createToolCallStep({ tool_call_id: 'tc-1', tool_id: 'search', params: {}, results: [] }),
        createToolCallStep({
          tool_call_id: 'tc-2',
          tool_id: 'get_index_info',
          params: {},
          results: [],
        }),
      ],
    }),
  },
};

// Same stopped tool call inside a failed turn, to confirm both terminals share the treatment.
export const FailedWithStoppedToolCall: Story = {
  args: {
    item: createFailedTurnItem({
      steps: [
        createToolCallStep({ tool_call_id: 'tc-1', tool_id: 'search', params: {}, results: [] }),
      ],
    }),
  },
};
