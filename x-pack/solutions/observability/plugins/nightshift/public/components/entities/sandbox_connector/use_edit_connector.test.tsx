/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { fetchConnector } from '@kbn/alerts-ui-shared/src/common/apis/fetch_connector';
import { useEditConnector } from './use_edit_connector';
import { makeScan } from '../../../data/source_scan/test_utils';
import {
  mockKibanaServices,
  renderWithProviders,
  sandboxConnector,
} from '../../../data/sandbox_connectors/test_utils';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('@kbn/alerts-ui-shared/src/common/apis/fetch_connector', () => ({
  fetchConnector: jest.fn(),
}));

const Harness = ({ connector }: { connector: ReturnType<typeof sandboxConnector> }) => {
  const { openEdit, editFlyout } = useEditConnector();
  return (
    <>
      <button type="button" onClick={() => openEdit(connector)} data-test-subj="open" />
      {editFlyout}
    </>
  );
};

type Interceptor = { request: (options: Record<string, unknown>) => void };

/**
 * Opens the edit form of a connector, saves it as the form would (a PUT with these secrets, then
 * the update callback with this config) and reports whether a scan was started.
 */
const edit = async ({
  typeId = '.pagerduty_mcp',
  name = 'PagerDuty MCP',
  latest,
  secrets,
  before = {},
  after = {},
}: {
  typeId?: string;
  name?: string;
  latest: ReturnType<typeof makeScan> | null;
  secrets: Record<string, unknown>;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}) => {
  const services = mockKibanaServices();
  services.fetchScan.mockImplementation(async (endpoint: string) =>
    endpoint.startsWith('POST') ? { started: true, status: makeScan() } : { status: latest }
  );
  let interceptor: Interceptor | undefined;
  services.http.intercept.mockImplementation(((candidate: Interceptor) => {
    interceptor = candidate;
    return jest.fn();
  }) as never);
  (fetchConnector as jest.Mock).mockResolvedValue({
    id: 'pd',
    actionTypeId: typeId,
    name,
    config: before,
  });
  renderWithProviders(<Harness connector={sandboxConnector('pd', { name })} />);
  fireEvent.click(screen.getByTestId('open'));
  await screen.findByTestId('editConnectorFlyoutStub');

  const props = (
    services.getEditConnectorFlyout.mock.calls as unknown as Array<[unknown]>
  )[0][0] as {
    onConnectorUpdated: (connector: unknown) => void;
  };
  interceptor!.request({
    method: 'PUT',
    path: '/api/actions/connector/pd',
    body: JSON.stringify({ name, config: after, secrets }),
  });
  act(() => props.onConnectorUpdated({ id: 'pd', actionTypeId: typeId, name, config: after }));
  // The decision reads the scan status first, then starts (or not) in the background.
  await new Promise((resolve) => setTimeout(resolve, 30));
  return services.fetch.mock.calls.filter(
    ([endpoint]) => endpoint.startsWith('POST') && endpoint.includes('/_scan')
  );
};

describe('useEditConnector: rescanning after a key is fixed', () => {
  it.each(['failed', 'interrupted', 'stopped'] as const)(
    'starts one scan of the connector after new secrets when its latest scan %s',
    async (state) => {
      const posts = await edit({
        latest: makeScan({ source: 'pagerduty', connector_id: 'pd', state }),
        secrets: { authHeader: 'Token token=abc' },
      });

      expect(posts).toHaveLength(1);
      expect(posts[0][1]).toEqual({
        params: { path: { source: 'pagerduty' }, body: { connector_id: 'pd' } },
        signal: null,
      });
    }
  );

  it('starts a scan after new secrets when the connector has never been scanned', async () => {
    expect(await edit({ latest: null, secrets: { authHeader: 'x' } })).toHaveLength(1);
  });

  it('counts the latest scan of another connector as none for this one', async () => {
    const posts = await edit({
      latest: makeScan({ source: 'pagerduty', connector_id: 'other', state: 'done' }),
      secrets: { authHeader: 'x' },
    });

    expect(posts).toHaveLength(1);
  });

  it('does not scan again when the latest scan finished', async () => {
    const posts = await edit({
      latest: makeScan({ source: 'pagerduty', connector_id: 'pd', state: 'done' }),
      secrets: { authHeader: 'x' },
    });

    expect(posts).toHaveLength(0);
  });

  it('starts nothing for a save that changed no credentials (a rename)', async () => {
    const posts = await edit({
      latest: makeScan({ source: 'pagerduty', connector_id: 'pd', state: 'failed' }),
      secrets: {},
      before: { selectedActions: ['a'] },
      after: { selectedActions: ['a'] },
    });

    expect(posts).toHaveLength(0);
  });

  it('starts nothing for a connector that cannot be scanned', async () => {
    const posts = await edit({
      typeId: '.new_relic',
      name: 'New Relic',
      latest: null,
      secrets: { apiKey: 'x' },
    });

    expect(posts).toHaveLength(0);
  });

  it('scans an HTTP preset connector (named after its service) like a native one', async () => {
    const posts = await edit({
      typeId: '.http',
      name: 'Rootly',
      latest: makeScan({ source: 'rootly', connector_id: 'pd', state: 'failed' }),
      secrets: { secretHeaders: { Authorization: 'Bearer x' } },
    });

    expect(posts).toHaveLength(1);
    expect(posts[0][1]).toEqual({
      params: { path: { source: 'rootly' }, body: { connector_id: 'pd' } },
      signal: null,
    });
  });
});
