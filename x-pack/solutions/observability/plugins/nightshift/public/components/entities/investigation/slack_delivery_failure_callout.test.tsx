/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { slackDeliveriesQueryKey } from '../../../data/query_keys';
import { SlackDeliveryFailureCallout } from './slack_delivery_failure_callout';

const start = (result: object) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const fetch = jest.fn().mockResolvedValue(result);
  const view = render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <SlackDeliveryFailureCallout
          investigationId="investigation"
          investigationsClient={{ fetch } as never}
          getUrlForApp={(app, options) => `/app/${app}${options?.path}`}
        />
      </QueryClientProvider>
    </I18nProvider>
  );
  return { ...view, queryClient };
};

it('keeps the overview clear when there is no findings delivery failure', async () => {
  const { queryClient } = start({ deliveries: [{ status: 'sent' }] });
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(screen.queryByTestId('nightshiftSlackDeliveryFailureCallout')).not.toBeInTheDocument();
});

it('links to the affected run and dismisses only the current failure', async () => {
  const run = {
    automationId: 'auto/1',
    investigationExecutionId: 'bound-1',
    startedAt: '2026-12-01T10:00:00.000Z',
  };
  const { queryClient } = start({
    deliveries: [{ status: 'failed', channel: 'C123' }],
    findingsFailure: { attemptId: 'first', run },
  });
  const link = await screen.findByRole('link', { name: 'View details' });
  expect(link).toHaveAttribute(
    'href',
    '/app/nightshift/automations/auto%2F1/runs?investigationExecutionId=bound-1&investigationStartedAt=2026-12-01T10%3A00%3A00.000Z'
  );
  expect(screen.queryByText('C123')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Dismiss Slack delivery warning' }));
  expect(screen.queryByTestId('nightshiftSlackDeliveryFailureCallout')).not.toBeInTheDocument();

  act(() => {
    queryClient.setQueryData(slackDeliveriesQueryKey('investigation'), {
      deliveries: [],
      findingsFailure: { attemptId: 'second' },
    });
  });
  expect(await screen.findByTestId('nightshiftSlackDeliveryFailureCallout')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'View details' })).not.toBeInTheDocument();
});
