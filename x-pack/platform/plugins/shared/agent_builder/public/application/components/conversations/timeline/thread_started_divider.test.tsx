/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import {
  EventActorType,
  TimelineEventType,
  type ThreadStartedEvent,
} from '@kbn/agent-builder-common';
import { useThreadParent } from '../../../hooks/threads/use_thread';
import { ThreadStartedDivider } from './thread_started_divider';

jest.mock('../../../hooks/threads/use_thread', () => ({
  ...jest.requireActual('../../../hooks/threads/use_thread'),
  useThreadParent: jest.fn(),
}));

const NOW = new Date('2026-06-15T12:00:00.000Z');

const event: ThreadStartedEvent = {
  id: 'thread-started-1',
  type: TimelineEventType.threadStarted,
  created_at: '2026-06-15T12:00:00.000Z',
  actor: { type: EventActorType.user, id: 'user-1' },
  data: {},
};

const renderDivider = () =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <ThreadStartedDivider event={event} />
      </IntlProvider>
    </EuiProvider>
  );

describe('ThreadStartedDivider', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('names the parent as a link and dates the thread', () => {
    jest.mocked(useThreadParent).mockReturnValue({
      id: 'parent-1',
      title: 'Polishing ESQL Query',
      href: '/app/agent_builder/agents/agent-1/conversations/parent-1',
      onClick: jest.fn(),
    });
    renderDivider();

    expect(screen.getByTestId('agentBuilderThreadStartedDivider')).toHaveTextContent(
      'New thread started from Polishing ESQL Query · Today'
    );
    expect(screen.getByTestId('agentBuilderThreadStartedParentLink')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/agent-1/conversations/parent-1'
    );
  });

  it('names the parent generically, without a link, when the parent is unknown', () => {
    jest.mocked(useThreadParent).mockReturnValue(undefined);
    renderDivider();

    expect(screen.getByTestId('agentBuilderThreadStartedDivider')).toHaveTextContent(
      'New thread started from Parent conversation · Today'
    );
    expect(screen.queryByTestId('agentBuilderThreadStartedParentLink')).not.toBeInTheDocument();
  });
});
