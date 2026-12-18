/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { SignificantEventsWorkflowStatus } from '@kbn/significant-events-schema';
import { KI_DASHBOARD_GENERATION_AGENT_ID } from '@kbn/significant-events-plugin/common';
import { SourceActionsColumn } from './source_actions_column';

const mockOpenChat = jest.fn();

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { agentBuilder: { openChat: mockOpenChat } } }),
}));

const SOURCE: NightshiftSource = {
  id: 'source-1',
  title: 'Nginx errors',
  tags: [],
  esql: 'FROM logs-nginx-*',
  type: 'logs',
  slug: 'nginx-errors',
  view_name: '$.nightshift.sources.default.nginx-errors',
  enabled: true,
  created_by: 'marco',
  created_at: '2026-09-01T00:00:00.000Z',
  updated_at: '2026-09-01T00:00:00.000Z',
  esql_updated_at: '2026-09-01T00:00:00.000Z',
};

const renderActions = (
  overrides: Partial<React.ComponentProps<typeof SourceActionsColumn>> = {}
) => {
  const props = {
    source: SOURCE,
    blocksActivity: false,
    isOnboardPending: false,
    onboardTooltip: 'Onboard source',
    onOnboard: jest.fn(),
    onStopOnboarding: jest.fn(),
    onDelete: jest.fn(),
    ...overrides,
  };
  const view = render(<SourceActionsColumn {...props} />);
  return { ...view, props };
};

describe('SourceActionsColumn', () => {
  beforeEach(() => {
    mockOpenChat.mockReset();
  });

  it('opens a chat with the KI dashboard agent for the source', () => {
    renderActions();

    fireEvent.click(screen.getByTestId('significantEventsAppSourcesTableCreateDashboardButton'));

    expect(mockOpenChat).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: KI_DASHBOARD_GENERATION_AGENT_ID,
        newConversation: true,
        initialMessage: expect.stringContaining('nginx-errors'),
      })
    );
  });

  it('disables dashboard creation while onboarding runs', () => {
    renderActions({ onboardingStatus: SignificantEventsWorkflowStatus.InProgress });

    expect(
      screen.getByTestId('significantEventsAppSourcesTableCreateDashboardButton')
    ).toBeDisabled();
  });

  it('offers onboarding but no delete when the user cannot change sources', () => {
    renderActions({ onDelete: undefined });

    expect(screen.getByTestId('significantEventsAppSourcesTableOnboardButton')).toBeEnabled();
    expect(
      screen.queryByTestId('significantEventsAppSourcesTableDeleteButton')
    ).not.toBeInTheDocument();
  });

  it('shows a disabled stop while a run is expected but not reported yet', () => {
    renderActions({
      isOnboardPending: true,
      onboardingStatus: SignificantEventsWorkflowStatus.Completed,
    });

    expect(screen.getByTestId('significantEventsAppSourcesTableStopButton')).toBeDisabled();
    expect(
      screen.queryByTestId('significantEventsAppSourcesTableOnboardButton')
    ).not.toBeInTheDocument();
  });

  it('disables stop from the click and brings it back when cancel fails', async () => {
    let rejectCancel: (error: Error) => void = () => undefined;
    const onStopOnboarding = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectCancel = reject;
        })
    );
    renderActions({
      onboardingStatus: SignificantEventsWorkflowStatus.InProgress,
      onStopOnboarding,
    });

    const stopButton = screen.getByTestId('significantEventsAppSourcesTableStopButton');
    fireEvent.click(stopButton);

    expect(onStopOnboarding).toHaveBeenCalledTimes(1);
    expect(stopButton).toBeDisabled();

    rejectCancel(new Error('cancel failed'));

    await waitFor(() => {
      expect(stopButton).toBeEnabled();
    });
  });

  it('starts onboarding after the click finishes so the click tracker still sees the run tag', async () => {
    // A real click flushes React before the window click listener runs. Starting the run
    // inside the handler swaps the Run button for Stop, and the click is tracked as stop.
    // jsdom cannot reproduce that ordering, so the test pins the deferral.
    const { props } = renderActions();

    const runButton = screen.getByTestId('significantEventsAppSourcesTableOnboardButton');
    expect(runButton).toHaveAttribute('data-ebt-action', 'runSourceOnboarding');

    fireEvent.click(runButton);

    expect(props.onOnboard).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(props.onOnboard).toHaveBeenCalledWith(SOURCE.id);
    });
  });

  it('keeps stop disabled after a successful cancel until the run leaves in progress', async () => {
    const onStopOnboarding = jest.fn().mockResolvedValue(undefined);
    const { rerender, props } = renderActions({
      onboardingStatus: SignificantEventsWorkflowStatus.InProgress,
      onStopOnboarding,
    });

    fireEvent.click(screen.getByTestId('significantEventsAppSourcesTableStopButton'));

    await waitFor(() => {
      expect(onStopOnboarding).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('significantEventsAppSourcesTableStopButton')).toBeDisabled();

    rerender(
      <SourceActionsColumn {...props} onboardingStatus={SignificantEventsWorkflowStatus.Canceled} />
    );

    expect(
      screen.queryByTestId('significantEventsAppSourcesTableStopButton')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('significantEventsAppSourcesTableOnboardButton')).toBeEnabled();

    rerender(
      <SourceActionsColumn
        {...props}
        onboardingStatus={SignificantEventsWorkflowStatus.InProgress}
      />
    );

    expect(screen.getByTestId('significantEventsAppSourcesTableStopButton')).toBeEnabled();
  });
});
