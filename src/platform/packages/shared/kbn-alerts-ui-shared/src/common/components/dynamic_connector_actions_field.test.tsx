/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { HttpSetup } from '@kbn/core/public';
import { useConnectorOAuthConnect } from '@kbn/response-ops-oauth-hooks';
import { fetchConnectorAuthStatus } from '../apis/fetch_connector_auth_status';
import type { ConnectorFormFlow } from '../contexts/connector_form_flow_context';
import { ConnectorFormFlowContext } from '../contexts/connector_form_flow_context';
import { DynamicConnectorActionsField } from './dynamic_connector_actions_field';

jest.mock('@kbn/response-ops-oauth-hooks', () => ({
  OAuthRedirectMode: { NewTab: 'new_tab', Redirect: 'redirect' },
  useConnectorOAuthConnect: jest.fn(),
}));
jest.mock('../apis/fetch_connector_auth_status', () => ({ fetchConnectorAuthStatus: jest.fn() }));

const mockConnect = jest.fn();
const mockUseConnectorOAuthConnect = useConnectorOAuthConnect as jest.Mock;
const mockFetchAuthStatus = fetchConnectorAuthStatus as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockUseConnectorOAuthConnect.mockReturnValue({
    connect: mockConnect,
    cancelConnect: jest.fn(),
    isConnecting: false,
    isAwaitingCallback: false,
  });
});

const TOOLS = [
  { name: 'search_docs', description: 'Search the docs', annotations: { readOnlyHint: true } },
  { name: 'delete_page', description: 'Delete a page', annotations: { destructiveHint: true } },
];

const renderField = ({
  post,
  connectorId,
  value = null,
  requiresAuthorization = false,
  flow = {},
}: {
  post: jest.Mock;
  connectorId: string | undefined;
  value?: string[] | null;
  requiresAuthorization?: boolean;
  flow?: ConnectorFormFlow;
}) => {
  const onChange = jest.fn();
  render(
    <ConnectorFormFlowContext.Provider value={flow}>
      <DynamicConnectorActionsField
        http={{ post } as unknown as HttpSetup}
        connectorId={connectorId}
        discoveryAction="listTools"
        requiresAuthorization={requiresAuthorization}
        value={value}
        onChange={onChange}
      />
    </ConnectorFormFlowContext.Provider>
  );
  return { onChange };
};

describe('DynamicConnectorActionsField', () => {
  it('disables discovery until the connector is saved', () => {
    renderField({ post: jest.fn(), connectorId: undefined });

    expect(screen.getByTestId('dynamicConnectorActionsDiscoverButton')).toBeDisabled();
  });

  it('runs listTools on the saved connector and lists the discovered tools', async () => {
    const post = jest.fn().mockResolvedValue({ status: 'ok', data: TOOLS });
    const { onChange } = renderField({ post, connectorId: 'conn-1' });

    await userEvent.click(screen.getByTestId('dynamicConnectorActionsDiscoverButton'));

    expect(post).toHaveBeenCalledWith('/api/actions/connector/conn-1/_execute', {
      body: JSON.stringify({
        params: { subAction: 'listTools', subActionParams: { refresh: true } },
      }),
    });
    // Nothing chosen yet: the first discovery selects the read-only tools.
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(['search_docs']));
  });

  it('shows the server error when discovery fails', async () => {
    const post = jest.fn().mockResolvedValue({ status: 'error', message: 'boom' });
    renderField({ post, connectorId: 'conn-1' });

    await userEvent.click(screen.getByTestId('dynamicConnectorActionsDiscoverButton'));

    await waitFor(() =>
      expect(screen.getByTestId('dynamicConnectorActionsDiscoverError')).toHaveTextContent('boom')
    );
  });

  it('keeps previously saved names selectable before any discovery', () => {
    renderField({ post: jest.fn(), connectorId: 'conn-1', value: ['search_docs'] });

    expect(screen.getByText('search_docs')).toBeInTheDocument();
  });
  describe('connectors that need authorization', () => {
    it('asks the user to authorize first and offers no discovery until then', async () => {
      mockFetchAuthStatus.mockResolvedValue({ 'conn-1': { userAuthStatus: 'not_connected' } });
      renderField({ post: jest.fn(), connectorId: 'conn-1', requiresAuthorization: true });

      await userEvent.click(await screen.findByTestId('dynamicConnectorActionsAuthorizeButton'));

      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('dynamicConnectorActionsDiscoverButton')).toBeNull();
    });

    it('offers discovery straight away when the connector is already authorized', async () => {
      mockFetchAuthStatus.mockResolvedValue({ 'conn-1': { userAuthStatus: 'connected' } });
      renderField({ post: jest.fn(), connectorId: 'conn-1', requiresAuthorization: true });

      expect(await screen.findByTestId('dynamicConnectorActionsDiscoverButton')).toBeEnabled();
      expect(screen.queryByTestId('dynamicConnectorActionsAuthorizeButton')).toBeNull();
    });

    it('discovers the tools once the authorization succeeds', async () => {
      mockFetchAuthStatus.mockResolvedValue({ 'conn-1': { userAuthStatus: 'not_connected' } });
      const post = jest.fn().mockResolvedValue({ status: 'ok', data: TOOLS });
      renderField({ post, connectorId: 'conn-1', requiresAuthorization: true });
      await screen.findByTestId('dynamicConnectorActionsAuthorizeButton');

      const { onSuccess } = mockUseConnectorOAuthConnect.mock.calls.at(-1)[0];
      await act(async () => onSuccess());

      await waitFor(() =>
        expect(post).toHaveBeenCalledWith(
          '/api/actions/connector/conn-1/_execute',
          expect.anything()
        )
      );
      expect(
        await screen.findByTestId('dynamicConnectorActionsDiscoverButton')
      ).toBeInTheDocument();
    });
  });
  describe('while the connector is being created', () => {
    it('saves the connector first, then discovers', async () => {
      const saveAndContinue = jest.fn().mockResolvedValue(undefined);
      renderField({ post: jest.fn(), connectorId: undefined, flow: { saveAndContinue } });

      await userEvent.click(screen.getByText('Save and discover tools'));

      expect(saveAndContinue).toHaveBeenCalledWith('discover');
    });

    it('saves again before authorizing, so settings changed since the first save apply', async () => {
      mockFetchAuthStatus.mockResolvedValue({ 'conn-1': { userAuthStatus: 'not_connected' } });
      const saveAndContinue = jest.fn().mockResolvedValue(undefined);
      renderField({
        post: jest.fn(),
        connectorId: undefined,
        requiresAuthorization: true,
        flow: { saveAndContinue, savedConnectorId: 'conn-1' },
      });

      await userEvent.click(await screen.findByText('Save and authorize'));

      expect(saveAndContinue).toHaveBeenCalledWith('authorize');
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('saves the connector first, then authorizes', async () => {
      const saveAndContinue = jest.fn().mockResolvedValue(undefined);
      renderField({
        post: jest.fn(),
        connectorId: undefined,
        requiresAuthorization: true,
        flow: { saveAndContinue },
      });

      await userEvent.click(screen.getByText('Save and authorize'));

      expect(saveAndContinue).toHaveBeenCalledWith('authorize');
    });
  });

  describe('when the connector was just saved', () => {
    it('starts the authorization the user asked for', async () => {
      mockFetchAuthStatus.mockResolvedValue({ 'conn-1': { userAuthStatus: 'not_connected' } });
      renderField({
        post: jest.fn(),
        connectorId: 'conn-1',
        requiresAuthorization: true,
        flow: { pendingStep: 'authorize' },
      });

      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(1));
    });

    it('discovers the tools the user asked for', async () => {
      const post = jest.fn().mockResolvedValue({ status: 'ok', data: TOOLS });
      renderField({
        post,
        connectorId: undefined,
        flow: { savedConnectorId: 'conn-1', pendingStep: 'discover' },
      });

      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    });
  });
});
