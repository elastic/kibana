/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { docLinksServiceMock, httpServiceMock } from '@kbn/core/public/mocks';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { QueryLogsStatusResponse } from '../../common/types';
import { QueryLogsApp } from './app';

const docLinks = docLinksServiceMock.createStartContract();
const queryLogsDocsUrl = docLinks.links.management.queryLogs;

const renderApp = (
  http: ReturnType<typeof httpServiceMock.createStartContract>,
  props: Partial<React.ComponentProps<typeof QueryLogsApp>> = {}
) =>
  renderWithKibanaRenderContext(
    <MockAppHeaderProvider>
      <QueryLogsApp deployment="selfManaged" docLinks={docLinks} http={http} {...props} />
    </MockAppHeaderProvider>
  );

describe('QueryLogsApp', () => {
  it('loads the status on mount and shows a spinner while the request is pending', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'enabled' });
    renderApp(http);

    expect(screen.getByLabelText('Loading query logs status')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/internal/query_logs/status', expect.any(Object));
    expect(await screen.findByText('Query logs were found.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading query logs status')).not.toBeInTheDocument();
  });

  it('shows the sample request and shipper guidance while waiting on self-managed', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'waiting' });
    renderApp(http);

    const prompt = await screen.findByTestId('queryLogsWaitingPrompt');
    expect(prompt).toContainElement(screen.getByText('Waiting for data'));
    expect(screen.getByText('Query logging is on.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No queries logged yet' })).toBeInTheDocument();
    expect(screen.getByText(/Elastic Agent or Filebeat.*another cluster/)).toBeInTheDocument();
    expect(prompt).toHaveTextContent('$ES_URL/$INDEX/_search?size=0');
    expect(screen.queryByText('Go to deployment')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read the guide/ })).toHaveAttribute(
      'href',
      queryLogsDocsUrl
    );
  });

  it('shows the destination guidance and deployment link while waiting on ECH', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'waiting' });
    const cloudDeploymentUrl = 'https://cloud.example.com/deployments/abc';
    renderApp(http, { deployment: 'ech', cloudDeploymentUrl });

    expect(await screen.findByText(/Logs and metrics.*another deployment/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Go to deployment/ })).toHaveAttribute(
      'href',
      cloudDeploymentUrl
    );
  });

  it('keeps the prompt visible while checking and removes the waiting status when logs arrive', async () => {
    const user = userEvent.setup();
    const http = httpServiceMock.createStartContract();
    const check = Promise.withResolvers<QueryLogsStatusResponse>();
    http.get.mockResolvedValueOnce({ state: 'waiting' }).mockReturnValueOnce(check.promise);
    renderApp(http);

    const button = await screen.findByRole('button', { name: 'Check again' });
    await user.click(button);
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(button).toBeDisabled();
    expect(screen.getByText('No queries logged yet')).toBeInTheDocument();
    check.resolve({ state: 'enabled' });
    expect(await screen.findByText('Query logs were found.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Query logs' })).toBeInTheDocument();
    expect(screen.queryByText('Waiting for data')).not.toBeInTheDocument();
  });

  it('allows another check after an inline error and clears it when still waiting', async () => {
    const user = userEvent.setup();
    const http = httpServiceMock.createStartContract();
    const retry = Promise.withResolvers<QueryLogsStatusResponse>();
    http.get
      .mockResolvedValueOnce({ state: 'waiting' })
      .mockRejectedValueOnce({ body: { message: 'Cluster unavailable' } })
      .mockReturnValueOnce(retry.promise);
    renderApp(http, { deployment: 'ech' });

    const button = await screen.findByRole('button', { name: 'Check again' });
    expect(screen.queryByText('Go to deployment')).not.toBeInTheDocument();
    await user.click(button);
    expect(await screen.findByText('Unable to check for query logs.')).toBeInTheDocument();
    expect(screen.queryByText('Cluster unavailable')).not.toBeInTheDocument();
    expect(button).toBeEnabled();
    await user.click(button);
    expect(button).toBeDisabled();
    retry.resolve({ state: 'waiting' });
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.queryByText('Unable to check for query logs.')).not.toBeInTheDocument();
  });

  it.each<[QueryLogsStatusResponse, string]>([
    [
      { state: 'noAccess', missingPrivilege: 'read' },
      'Missing Elasticsearch index privilege read on logs-elasticsearch.querylog-*.',
    ],
    [
      { state: 'noAccess', missingPrivilege: 'monitor' },
      'Missing Elasticsearch cluster privilege monitor. Kibana needs it to check whether query logging is enabled when no logs are available.',
    ],
  ])('explains the missing %j privilege', async (status, explanation) => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue(status);
    renderApp(http);

    expect(await screen.findByTestId('queryLogsNoAccessPrompt')).toBeInTheDocument();
    expect(screen.getByText('Contact your administrator for access')).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'P' && element.textContent === explanation
      )
    ).toBeInTheDocument();
  });

  it('shows Cloud setup steps and a deployment link when not enabled on ECH', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'notEnabled' });
    renderApp(http, {
      deployment: 'ech',
      cloudDeploymentUrl: 'https://cloud.example.com/deployments/abc',
    });

    expect(await screen.findByTestId('queryLogsNotEnabledPrompt')).toBeInTheDocument();
    expect(screen.getByText(/Turn on Logs and metrics/)).toBeInTheDocument();
    expect(screen.getByTestId('queryLogsGoToDeploymentLink')).toHaveAttribute(
      'href',
      'https://cloud.example.com/deployments/abc'
    );
    expect(screen.getByTestId('queryLogsGoToDocsLink')).toHaveAttribute('href', queryLogsDocsUrl);
  });

  it('shows shipper setup steps and no deployment link when not enabled on self-managed', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ state: 'notEnabled' });
    renderApp(http);

    expect(await screen.findByTestId('queryLogsNotEnabledPrompt')).toBeInTheDocument();
    expect(screen.getByText(/Use Elastic Agent or Filebeat/)).toBeInTheDocument();
    expect(screen.queryByTestId('queryLogsGoToDeploymentLink')).not.toBeInTheDocument();
    expect(screen.getByTestId('queryLogsGoToDocsLink')).toHaveAttribute('href', queryLogsDocsUrl);
  });

  it('shows a generic message when loading the status fails', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockRejectedValue({ body: { message: 'Cluster unavailable' } });
    renderApp(http);

    expect(await screen.findByText('Unable to load query logs.')).toBeInTheDocument();
    expect(screen.queryByText('Cluster unavailable')).not.toBeInTheDocument();
  });
});
