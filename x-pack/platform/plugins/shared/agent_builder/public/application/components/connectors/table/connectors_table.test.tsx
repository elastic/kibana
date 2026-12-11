/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import type { ConnectorItem } from '../../../../../common/http_api/tools';
import { OAUTH_STATUS } from '../../../../../common/http_api/tools';
import { labels } from '../../../utils/i18n';
import { AgentBuilderConnectorsTable } from './connectors_table';

const mockUseListConnectors = jest.fn();
const mockServices = { isEarsEnabled: true, isEarsExperimentalEnabled: false };
const mockConnectorTypeIcon = jest.fn((_props: { actionTypeId: string; icon?: string }) => (
  <span data-test-subj="connectorTypeIcon" />
));

jest.mock('../../../hooks/tools/use_mcp_connectors', () => ({
  useListConnectors: (...args: unknown[]) => mockUseListConnectors(...args),
}));

jest.mock('../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => mockServices,
}));

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: { capabilities: { actions: { delete: true } } },
      notifications: { toasts: { addSuccess: jest.fn(), addDanger: jest.fn() } },
      analytics: { reportEvent: jest.fn() },
      plugins: {
        triggersActionsUi: {
          actionTypeRegistry: {
            has: (id: string) => id === '.legacy',
            get: () => ({ actionTypeTitle: 'Legacy title' }),
          },
        },
      },
    },
  }),
}));

jest.mock('../../../context/connectors_provider', () => ({
  useConnectorsActions: () => ({
    editConnector: jest.fn(),
    deleteConnector: jest.fn(),
    invalidateConnectors: jest.fn(),
  }),
}));

jest.mock('@kbn/response-ops-oauth-hooks', () => ({
  OAuthRedirectMode: { NewTab: 'newTab' },
  useConnectorOAuthConnect: () => ({ connect: jest.fn() }),
  useConnectorOAuthDisconnect: () => ({ disconnect: jest.fn(), isLoading: false }),
}));

jest.mock('../connector_type_icon', () => ({
  ConnectorTypeIcon: (props: { actionTypeId: string; icon?: string }) =>
    mockConnectorTypeIcon(props),
}));

jest.mock('./connectors_table_header', () => ({ ConnectorsTableHeader: () => null }));

jest.mock('./connectors_table_quick_actions', () => ({
  ConnectorQuickActions: () => null,
  connectorQuickActionsHoverStyles: {},
}));

const makeConnector = (overrides: Partial<ConnectorItem> = {}): ConnectorItem => ({
  id: 'c1',
  name: 'My connector',
  actionTypeId: '.catalog-only',
  isPreconfigured: false,
  isDeprecated: false,
  isSystemAction: false,
  isConnectorTypeDeprecated: false,
  subActions: [],
  ...overrides,
});

const earsConnector = (overrides: Partial<ConnectorItem> = {}) =>
  makeConnector({ config: { authType: 'ears' }, ...overrides });

const renderTable = (connectors: ConnectorItem[]) => {
  mockUseListConnectors.mockReturnValue({ connectors, isLoading: false, error: null });
  return render(
    <EuiProvider>
      <IntlProvider locale="en">
        <AgentBuilderConnectorsTable />
      </IntlProvider>
    </EuiProvider>
  );
};

const earsBadge = (id: string) =>
  screen.queryByTestId(`agentBuilderConnectorsEarsDisabledBadge-${id}`);

describe('AgentBuilderConnectorsTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockServices.isEarsEnabled = true;
    mockServices.isEarsExperimentalEnabled = false;
  });

  describe('EARS experimental connectors', () => {
    it('disables an experimental EARS connector, even when its type is not in the in-tree specs', () => {
      renderTable([earsConnector({ isEarsExperimental: true })]);

      expect(earsBadge('c1')).toBeInTheDocument();
    });

    it('does not disable an EARS connector whose type is not experimental', () => {
      renderTable([earsConnector({ isEarsExperimental: false })]);

      expect(earsBadge('c1')).not.toBeInTheDocument();
    });

    it('does not disable an EARS connector that has no experimental flag', () => {
      renderTable([earsConnector()]);

      expect(earsBadge('c1')).not.toBeInTheDocument();
    });

    it('enables an experimental EARS connector once experimental EARS is on', () => {
      mockServices.isEarsExperimentalEnabled = true;

      renderTable([earsConnector({ isEarsExperimental: true })]);

      expect(earsBadge('c1')).not.toBeInTheDocument();
    });

    it('disables every EARS connector while EARS is off', () => {
      mockServices.isEarsEnabled = false;

      renderTable([earsConnector({ isEarsExperimental: false })]);

      expect(earsBadge('c1')).toBeInTheDocument();
    });

    it('never disables a connector that does not use EARS', () => {
      renderTable([makeConnector({ isEarsExperimental: true, config: { authType: 'bearer' } })]);

      expect(earsBadge('c1')).not.toBeInTheDocument();
    });
  });

  describe('disconnect action', () => {
    const openMenu = async () => {
      const user = userEvent.setup();
      await user.click(
        screen.getAllByRole('button', {
          name: labels.connectors.connectorContextMenuButtonLabel,
        })[0]
      );
    };

    const authorizedEars = (overrides: Partial<ConnectorItem> = {}) =>
      earsConnector({ oauthStatus: OAUTH_STATUS.AUTHORIZED, ...overrides });

    it('hides disconnect for an experimental EARS connector while experimental EARS is off', async () => {
      renderTable([authorizedEars({ isEarsExperimental: true })]);

      await openMenu();

      expect(screen.getByText(labels.connectors.editConnectorButtonLabel)).toBeInTheDocument();
      expect(screen.queryByText(labels.connectors.disconnectButtonLabel)).not.toBeInTheDocument();
    });

    it('offers disconnect for an EARS connector whose type is not experimental', async () => {
      renderTable([authorizedEars({ isEarsExperimental: false })]);

      await openMenu();

      expect(screen.getByText(labels.connectors.disconnectButtonLabel)).toBeInTheDocument();
    });
  });

  describe('connector type', () => {
    it('shows the type display name the connector spec serves', () => {
      renderTable([makeConnector({ typeDisplayName: 'Catalog only' })]);

      expect(screen.getByText('Catalog only')).toBeInTheDocument();
    });

    it('falls back to the registry title, then to the type id', () => {
      renderTable([
        makeConnector({ id: 'legacy', name: 'Legacy one', actionTypeId: '.legacy' }),
        makeConnector({ id: 'other', name: 'Other one', actionTypeId: '.other' }),
      ]);

      expect(screen.getByText('Legacy title')).toBeInTheDocument();
      expect(screen.getByText('.other')).toBeInTheDocument();
    });

    it('passes the spec icon to the connector type icon', () => {
      renderTable([makeConnector({ icon: '/internal/actions/icons/catalog-only' })]);

      expect(mockConnectorTypeIcon).toHaveBeenCalledWith(
        expect.objectContaining({
          actionTypeId: '.catalog-only',
          icon: '/internal/actions/icons/catalog-only',
        })
      );
    });
  });
});
