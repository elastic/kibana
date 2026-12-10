/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescriptionList } from '@elastic/eui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { RELAY_APP_BINDINGS_QUERY_KEY } from '../../../data/relay_apps/use_relay_app_bindings';
import { SlackDeliveryStatus } from './slack_delivery_status';

const channelNotConnectedMessage =
  'This channel is not connected. Connect it in the Elastic Slack app settings.';

it('keeps channel names across delivery states and shows the recorded Slack message', async () => {
  jest.useFakeTimers();
  const queryClient = new QueryClient();
  try {
    const destination = {
      id: 'slack-ops',
      channel: 'C0OPS',
      attemptedAt: '2026-11-24T10:00:00.000Z',
    };
    const review = { ...destination, id: 'slack-review', channel: 'C08REVIEW01' };
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ deliveries: [] })
      .mockResolvedValueOnce({
        deliveries: [
          { ...destination, status: 'sending', phase: 'started' },
          { ...review, status: 'sending', phase: 'started' },
        ],
      })
      .mockResolvedValueOnce({
        deliveries: [
          { ...destination, status: 'sent', phase: 'started' },
          { ...review, status: 'failed', phase: 'completed' },
        ],
      })
      .mockResolvedValue({
        deliveries: [
          {
            ...destination,
            status: 'failed',
            phase: 'completed',
            message: 'Slack rate-limited this request.',
          },
          {
            ...review,
            status: 'failed',
            phase: 'completed',
            message: channelNotConnectedMessage,
          },
        ],
      });
    render(
      <I18nProvider>
        <QueryClientProvider client={queryClient}>
          <EuiDescriptionList type="column">
            <SlackDeliveryStatus
              http={
                {
                  get: jest.fn((path: string) =>
                    Promise.resolve(
                      path.endsWith('/bindings')
                        ? { bindings: [{ channel: 'C0OPS', displayName: 'ops' }] }
                        : { channels: [{ channel: review.channel, displayName: 'review' }] }
                    )
                  ),
                } as never
              }
              investigationsClient={{ fetch } as never}
              investigationId="investigation"
              executionId="bound-execution"
              firstReceiptPollUntil={Date.now() + 30_000}
              settingsHref="/app/nightshift/settings/general"
            />
          </EuiDescriptionList>
        </QueryClientProvider>
      </I18nProvider>
    );
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByTestId('nightshiftSlackDeliveryStatus')).not.toBeInTheDocument();

    await act(async () => jest.advanceTimersByTime(5_000));

    expect(await screen.findAllByText('Sending')).toHaveLength(2);
    expect(screen.getByText('Slack delivery status')).toBe(screen.getByRole('term'));
    expect(await screen.findByText('#ops')).toBeInTheDocument();
    expect(screen.getByRole('definition')).toHaveTextContent('#ops');
    expect(await screen.findByText('#review')).toBeInTheDocument();
    expect(screen.queryByText(/Slack delivery could not be confirmed/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open Slack settings' })).not.toBeInTheDocument();

    await act(async () => jest.advanceTimersByTime(5_000));

    expect(await screen.findByText('Delivered')).toBeInTheDocument();
    expect(screen.getByText('#review')).toBeVisible();
    expect(
      screen.getByText('Check the Slack connector and its access to this channel.')
    ).toBeVisible();

    await act(async () => jest.advanceTimersByTime(30_000));

    expect(await screen.findByText('Slack rate-limited this request.')).toBeVisible();
    expect(screen.getAllByText('Failed')).toHaveLength(2);
    expect(screen.getByText('#review')).toBeVisible();
    expect(screen.getByText(channelNotConnectedMessage)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Slack settings' })).toHaveAttribute(
      'href',
      '/app/nightshift/settings/general'
    );

    act(() => {
      queryClient.setQueryData([...RELAY_APP_BINDINGS_QUERY_KEY, 'all'], {
        bindings: [
          { channel: 'C0OPS', displayName: 'ops' },
          { channel: review.channel, displayName: 'review' },
        ],
        isComplete: true,
      });
    });

    expect(screen.getByText(channelNotConnectedMessage)).toBeVisible();
  } finally {
    queryClient.clear();
    jest.useRealTimers();
  }
});

it.each(['an HTTP error', 'an invalid response'])(
  'can refresh from %s and shows the recorded message to read-only users',
  async (failure) => {
    const queryClient = new QueryClient({ logger: { ...console, error: jest.fn() } });
    const fetch = jest.fn();
    if (failure === 'an HTTP error') {
      fetch.mockRejectedValueOnce(
        Object.assign(new Error('Internal connector details'), {
          request: {},
          response: { status: 500 },
        })
      );
    } else {
      fetch.mockResolvedValueOnce({});
    }
    fetch.mockResolvedValue({
      deliveries: [
        {
          id: 'slack-ops',
          channel: 'C0OPS',
          attemptedAt: '2026-11-24T10:00:00.000Z',
          phase: 'completed',
          status: 'failed',
          message: channelNotConnectedMessage,
        },
      ],
    });
    const get = jest.fn().mockResolvedValue({ bindings: [] });
    try {
      render(
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <EuiDescriptionList type="column">
              <SlackDeliveryStatus
                http={{ get } as never}
                investigationsClient={{ fetch } as never}
                investigationId="investigation"
                executionId="bound-execution"
              />
            </EuiDescriptionList>
          </QueryClientProvider>
        </I18nProvider>
      );

      const refresh = await screen.findByRole('button', { name: 'Refresh status' });
      if (failure === 'an HTTP error') {
        expect(screen.getByText('Slack delivery status is unavailable (HTTP 500).')).toBeVisible();
        expect(screen.queryByText('Internal connector details')).not.toBeInTheDocument();
      }
      fireEvent.click(refresh);

      expect(await screen.findByText(channelNotConnectedMessage)).toBeVisible();
      expect(screen.getByText('C0OPS')).toBeVisible();
      expect(screen.queryByRole('link', { name: 'Open Slack settings' })).not.toBeInTheDocument();
      expect(get).toHaveBeenCalledTimes(1);
      expect(get.mock.calls[0][0]).toMatch(/\/bindings$/);
    } finally {
      queryClient.clear();
    }
  }
);

it('shows a refresh action when a poll fails after an empty response', async () => {
  jest.useFakeTimers();
  const queryClient = new QueryClient({ logger: { ...console, error: jest.fn() } });
  const fetch = jest
    .fn()
    .mockResolvedValueOnce({ deliveries: [] })
    .mockRejectedValueOnce(
      Object.assign(new Error('Internal connector details'), {
        request: {},
        response: { status: 500 },
      })
    )
    .mockResolvedValue({ deliveries: [] });

  try {
    render(
      <I18nProvider>
        <QueryClientProvider client={queryClient}>
          <EuiDescriptionList type="column">
            <SlackDeliveryStatus
              http={{ get: jest.fn() } as never}
              investigationsClient={{ fetch } as never}
              investigationId="investigation"
              executionId="bound-execution"
            />
          </EuiDescriptionList>
        </QueryClientProvider>
      </I18nProvider>
    );
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByTestId('nightshiftSlackDeliveryStatus')).not.toBeInTheDocument();

    await act(async () => jest.advanceTimersByTime(30_000));

    expect(
      await screen.findByText('Slack delivery status is unavailable (HTTP 500).')
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await waitFor(() => {
      expect(screen.queryByTestId('nightshiftSlackDeliveryStatus')).not.toBeInTheDocument();
    });
  } finally {
    queryClient.clear();
    jest.useRealTimers();
  }
});
