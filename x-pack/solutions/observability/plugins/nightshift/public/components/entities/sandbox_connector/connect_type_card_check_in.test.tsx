/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { ConnectTypeCard } from './connect_type_card';
import {
  actionType,
  mockKibanaServices,
  renderWithProviders,
  sandboxConnector,
} from '../../../data/sandbox_connectors/test_utils';
import { makeScan } from '../../../data/source_scan/test_utils';
import { CHECK_IN_DEBOUNCE_MS } from '../../../data/source_scan/should_start_on_check_in';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

const github = actionType('.github', { source: 'spec' });
const connectors = [sandboxConnector('a'), sandboxConnector('b')];
const MINUTE = 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const scanPosts = (services: ReturnType<typeof mockKibanaServices>) =>
  services.fetch.mock.calls.filter(
    ([endpoint]) => endpoint.includes('/_scan') && endpoint.startsWith('POST')
  );

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const settle = () => wait(CHECK_IN_DEBOUNCE_MS + 400);

/** Renders the GitHub card with connector `a` assigned; `latest` is what GET _scan answers. */
const setup = async (latest: ReturnType<typeof makeScan> | null = null) => {
  const services = mockKibanaServices({ types: [github], connectors, assigned: ['a'] });
  services.fetchScan.mockImplementation(async (endpoint: string) =>
    endpoint.startsWith('POST')
      ? { started: true, status: makeScan({ connector_id: 'b', state: 'running' }) }
      : { status: latest }
  );
  renderWithProviders(
    <ConnectTypeCard
      group={{ actionType: github, connectors, assignedCount: 1 }}
      ebtElement="test"
    />
  );
  await waitFor(() => expect(screen.getByTestId('.github-connect')).toBeEnabled());
  fireEvent.click(screen.getByTestId('.github-connect'));
  await screen.findByTestId('nightshiftConnectorListToggle-b');
  await waitFor(() => expect(screen.getByTestId('nightshiftConnectorListToggle-a')).toBeChecked());
  // Let the card's own status query answer before anything is ticked.
  await wait(50);
  return services;
};

const toggleB = () => fireEvent.click(screen.getByTestId('nightshiftConnectorListToggle-b'));

describe('ConnectTypeCard: checking an existing connector in', () => {
  it('starts exactly one scan, after the credentials check', async () => {
    const services = await setup();

    toggleB();
    await waitFor(() => expect(scanPosts(services)).toHaveLength(1), { timeout: 3000 });
    await settle();

    expect(scanPosts(services)).toHaveLength(1);
    expect(services.fetchCheck).toHaveBeenCalledTimes(1);
    expect(scanPosts(services)[0][1]).toEqual({
      params: { path: { source: 'github' }, body: { connector_id: 'b' } },
      signal: null,
    });
    expect(services.agents.addConnectorToAgent).toHaveBeenCalledTimes(1);
  });

  it('starts at most one scan for rapid toggling and double clicks', async () => {
    const services = await setup();

    toggleB();
    toggleB();
    toggleB();
    await settle();
    await waitFor(() => expect(services.agents.addConnectorToAgent).toHaveBeenCalled());

    expect(scanPosts(services).length).toBeLessThanOrEqual(1);
  });

  it('starts nothing when unchecked within the debounce window', async () => {
    const services = await setup();

    toggleB();
    await waitFor(() => expect(services.agents.addConnectorToAgent).toHaveBeenCalled());
    toggleB();
    await settle();

    expect(scanPosts(services)).toHaveLength(0);
    expect(services.fetchCheck).not.toHaveBeenCalled();
  });

  it('does not scan when a scan of the connector finished 12 minutes ago', async () => {
    const services = await setup(makeScan({ connector_id: 'b', finished_at: ago(12 * MINUTE) }));

    toggleB();
    await settle();

    expect(services.agents.addConnectorToAgent).toHaveBeenCalledTimes(1);
    expect(scanPosts(services)).toHaveLength(0);
    expect(services.fetchCheck).not.toHaveBeenCalled();
  });

  it('does not scan when the connector is already scanning', async () => {
    const services = await setup(makeScan({ connector_id: 'b', state: 'running' }));

    toggleB();
    await settle();

    expect(scanPosts(services)).toHaveLength(0);
  });

  it('scans when the last scan of the connector finished long ago', async () => {
    const services = await setup(
      makeScan({ connector_id: 'b', finished_at: ago(2 * 60 * MINUTE) })
    );

    toggleB();
    await waitFor(() => expect(scanPosts(services)).toHaveLength(1), { timeout: 3000 });
  });

  it('shows the hint and starts no scan when the source rejects the credentials', async () => {
    const services = await setup();
    services.fetchCheck.mockResolvedValue({
      result: 'auth_failed',
      status: 401,
      hint: 'Bad token',
    });

    toggleB();
    await waitFor(() => expect(services.toasts.addDanger).toHaveBeenCalled(), { timeout: 3000 });

    expect(scanPosts(services)).toHaveLength(0);
  });

  it('never starts or stops a scan when a connector is unchecked', async () => {
    const services = await setup();

    fireEvent.click(screen.getByTestId('nightshiftConnectorListToggle-a'));
    await settle();

    expect(services.agents.removeConnectorFromAgent).toHaveBeenCalledTimes(1);
    expect(scanPosts(services)).toHaveLength(0);
    expect(services.fetchCheck).not.toHaveBeenCalled();
  });
});
