/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fetchConnector } from '@kbn/alerts-ui-shared/src/common/apis/fetch_connector';
import { useAddConnectorFlyout } from './use_add_connector_flyout';
import {
  actionType,
  mockKibanaServices,
  renderWithProviders,
} from '../../../data/sandbox_connectors/test_utils';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('@kbn/react-kibana-mount', () => ({ toMountPoint: (node: unknown) => node }));
jest.mock('@kbn/alerts-ui-shared/src/common/apis/fetch_connector', () => ({
  fetchConnector: jest.fn(),
}));

const Harness = ({ typeId }: { typeId: string }) => {
  const { openAdd, addFlyout } = useAddConnectorFlyout();
  return (
    <>
      <button
        type="button"
        onClick={() => openAdd(actionType(typeId, { source: 'spec' }))}
        data-test-subj="open"
      />
      {addFlyout}
    </>
  );
};

/** Opens the form for the type and reports the connector as created, as the real form does. */
const create = async (typeId: string, services: ReturnType<typeof mockKibanaServices>) => {
  renderWithProviders(<Harness typeId={typeId} />);
  fireEvent.click(screen.getByTestId('open'));
  await screen.findByTestId('addConnectorFlyoutStub');
  const props = (
    services.getAddConnectorFlyout.mock.calls as unknown as Array<[unknown]>
  )[0][0] as {
    onConnectorCreated: (connector: { id: string; name: string }) => void;
  };
  props.onConnectorCreated({ id: 'new', name: 'New one' });
};

const scanPosts = (services: ReturnType<typeof mockKibanaServices>) =>
  services.fetch.mock.calls.filter(
    ([endpoint]) => endpoint.includes('/_scan') && endpoint.startsWith('POST')
  );

describe('useAddConnectorFlyout: checking the credentials before the first scan', () => {
  it.each([
    ['.pagerduty_mcp', 'pagerduty'],
    ['.rootly', 'rootly'],
    ['.github', 'github'],
  ])(
    'checks a new %s connector and starts one scan when it is accepted',
    async (typeId, source) => {
      const services = mockKibanaServices();
      await create(typeId, services);

      await waitFor(() => expect(scanPosts(services)).toHaveLength(1));
      expect(services.fetchCheck).toHaveBeenCalledWith({
        params: { path: { source }, body: { connector_id: 'new' } },
        signal: null,
      });
      expect(scanPosts(services)[0][1]).toEqual({
        params: { path: { source }, body: { connector_id: 'new' } },
        signal: null,
      });
      expect(services.toasts.addDanger).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      '.pagerduty_mcp',
      'PagerDuty',
      'PagerDuty rejected this key. Paste the API token only; the Token token= prefix is added for you.',
    ],
    [
      '.rootly',
      'Rootly',
      'Rootly rejected this token. Paste the API token only, Bearer is added for you.',
    ],
    [
      '.github',
      'GitHub',
      'GitHub rejected this token. Check it has read access to the organisation.',
    ],
  ])(
    'shows the hint with Edit connector and starts no scan for a rejected %s',
    async (typeId, name, hint) => {
      const services = mockKibanaServices();
      services.fetchCheck.mockResolvedValue({ result: 'auth_failed', status: 401, hint });
      await create(typeId, services);

      await waitFor(() => expect(services.toasts.addDanger).toHaveBeenCalled());
      const toast = services.toasts.addDanger.mock.calls[0][0] as {
        title: string;
        text: React.ReactNode;
      };
      expect(toast.title).toBe(`${name} did not accept the credentials`);
      render(<>{toast.text}</>);
      expect(screen.getByText(hint)).toBeInTheDocument();
      expect(scanPosts(services)).toHaveLength(0);

      (fetchConnector as jest.Mock).mockResolvedValue({ id: 'new', actionTypeId: typeId, name });
      fireEvent.click(screen.getByTestId('nightshiftSourceCheckEdit'));
      expect(await screen.findByTestId('editConnectorFlyoutStub')).toBeInTheDocument();
      expect(fetchConnector).toHaveBeenCalledWith('new', expect.anything());
    }
  );

  it('starts the scan anyway when the source cannot be reached', async () => {
    const services = mockKibanaServices();
    services.fetchCheck.mockResolvedValue({ result: 'unreachable' });
    await create('.rootly', services);

    await waitFor(() => expect(scanPosts(services)).toHaveLength(1));
    expect(services.toasts.addDanger).not.toHaveBeenCalled();
  });

  it('checks and scans nothing for a type that is not scannable', async () => {
    const services = mockKibanaServices();
    await create('.new_relic', services);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(services.fetchCheck).not.toHaveBeenCalled();
    expect(scanPosts(services)).toHaveLength(0);
  });
});
