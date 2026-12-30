/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { AgentBuilderStorybookProvider } from '../../../../__storybook__/agent_builder_storybook_provider';
import { ThreadCreatedEvent } from './thread_created_event';
import { createThreadCreatedEvent, createThreadSummary } from './thread_created_event.factory';

const meta: Meta<typeof ThreadCreatedEvent> = {
  title: 'Conversations/Timeline/Thread Created',
  component: ThreadCreatedEvent,
  decorators: [
    (Story) => (
      <AgentBuilderStorybookProvider conversationId="parent-1" agentId="agent-1">
        <div style={{ maxWidth: 600, padding: 24 }}>
          <Story />
        </div>
      </AgentBuilderStorybookProvider>
    ),
  ],
};
export default meta;

type Story = StoryObj<typeof ThreadCreatedEvent>;

export const Default: Story = {
  args: {
    event: createThreadCreatedEvent(),
    summary: createThreadSummary(),
  },
};

export const Empty: Story = {
  args: {
    event: createThreadCreatedEvent(),
    summary: createThreadSummary({
      title: '',
      user_message: undefined,
      message_count: 0,
      participant_count: 0,
    }),
  },
};

export const Loading: Story = {
  args: {
    event: createThreadCreatedEvent(),
    isSummaryLoading: true,
  },
};

export const UntitledWithMessages: Story = {
  args: {
    event: createThreadCreatedEvent(),
    summary: createThreadSummary({
      title: '',
      message_count: 1,
      participant_count: 1,
    }),
  },
};
