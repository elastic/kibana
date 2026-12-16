/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import React from 'react';

import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { coreMock } from '@kbn/core/public/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';

import { mockAuthenticatedUser } from '../../../../common/model/authenticated_user.mock';
import { securityMock } from '../../../mocks';
import { Providers } from '../application_connections_management_app';
import { ApplicationConnectionsPage } from '../application_connections_page';

jest.mock('../assets/illustration_empty_state.svg', () => 'illustration-empty-state-mock.svg', {
  virtual: true,
});

jest.mock('@kbn/core-user-profile-browser-hooks', () => {
  const actual = jest.requireActual('@kbn/core-user-profile-browser-hooks');
  return {
    ...actual,
    useCurrentUser: jest.fn(() => ({
      isLoading: false,
      user: { username: 'current_user', displayName: 'Current User' },
    })),
  };
});

type CoreStartMock = ReturnType<typeof coreMock.createStart>;

interface GetResponses {
  clients?: unknown;
  connections?: unknown;
}

function setupHttpResponses(coreStart: CoreStartMock, responses: GetResponses) {
  coreStart.http.get.mockImplementation(((path: string) => {
    if (path.endsWith('/oauth/clients')) {
      return Promise.resolve(responses.clients ?? { clients: [] });
    }
    if (path.endsWith('/oauth/connections')) {
      return Promise.resolve(responses.connections ?? { connections: [] });
    }
    return Promise.resolve({});
  }) as typeof coreStart.http.get);
}

function renderPage(coreStart: CoreStartMock) {
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const { authc } = securityMock.createSetup();
  authc.getCurrentUser.mockResolvedValue(
    mockAuthenticatedUser({ username: 'current_user', full_name: 'Current User' })
  );
  return render(
    coreStart.rendering.addContext(
      <MockAppHeaderProvider>
        <Providers services={coreStart} authc={authc} history={history}>
          <ApplicationConnectionsPage http={coreStart.http} />
        </Providers>
      </MockAppHeaderProvider>
    )
  );
}

describe('ApplicationConnections', () => {
  let coreStart: CoreStartMock;

  beforeEach(() => {
    coreStart = coreMock.createStart();
  });

  it('renders the empty prompt inside the table noItemsMessage when there are no clients', async () => {
    setupHttpResponses(coreStart, {
      clients: { clients: [] },
      connections: { connections: [] },
    });
    coreStart.application.getUrlForApp.mockImplementation((appId, options) => {
      return `/mock/app/${appId}${options?.path ?? ''}`;
    });

    const { findAllByTestId, getAllByTestId, getByTestId, getByPlaceholderText } =
      renderPage(coreStart);

    // `EuiBasicTable` renders its `noItemsMessage` twice: once in the visible table body and
    // once inside a screen-reader-only `<caption>` that EUI mounts behind a 500ms `EuiDelayRender`.
    // Both copies carry the `applicationConnectionsEmptyPrompt` test subject, so scope every
    // assertion to the visible body copy — otherwise a slow first render races the delayed caption
    // duplicate and the singular queries throw "Found multiple elements". A genuine double-render
    // in the body would still fail the `toHaveLength(1)` guard below.
    await findAllByTestId('applicationConnectionsEmptyPrompt');
    const visiblePrompts = getAllByTestId('applicationConnectionsEmptyPrompt').filter(
      (element) => !element.closest('caption')
    );
    expect(visiblePrompts).toHaveLength(1);
    const [emptyPrompt] = visiblePrompts;

    expect(within(emptyPrompt).getByText(/No application connections/)).toBeInTheDocument();
    expect(
      within(emptyPrompt).getByText(/Get started by creating MCP clients/)
    ).toBeInTheDocument();
    const addButton = within(emptyPrompt).getByTestId('applicationConnectionsEmptyPromptAddButton');
    expect(addButton).toBeInTheDocument();
    expect(addButton).toHaveAttribute(
      'href',
      '/mock/app/agent_builder/manage/tools/mcp_clients/new'
    );
    const learnMoreLink = within(emptyPrompt).getByTestId(
      'applicationConnectionsEmptyPromptLearnMoreLink'
    );
    expect(learnMoreLink).toBeInTheDocument();
    expect(learnMoreLink).toHaveAttribute(
      'href',
      coreStart.docLinks.links.applicationConnections.oauthClients
    );

    expect(getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(
      'Application connections'
    );
    const manageClientsLink = getByTestId('applicationConnectionsManageClientsLink');
    expect(manageClientsLink).toBeInTheDocument();
    expect(manageClientsLink).toHaveAttribute(
      'href',
      '/mock/app/agent_builder/manage/tools/mcp_clients'
    );
    fireEvent.click(manageClientsLink);
    expect(coreStart.application.navigateToApp).toHaveBeenCalledWith('agent_builder', {
      path: '/manage/tools/mcp_clients',
    });

    expect(getByPlaceholderText('Search')).toBeInTheDocument();
    expect(getByTestId('applicationConnectionsTable')).toBeInTheDocument();
  }, 15_000);

  it('shows clients that have zero connections in the grouped view', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-without-conn',
            client_name: 'Unused MCP app',
            resource: 'cluster:elastic',
          },
        ],
      },
      connections: { connections: [] },
    });

    const { findByText, findByTestId, queryByText, queryByTestId } = renderPage(coreStart);

    expect(await findByText('Unused MCP app')).toBeInTheDocument();
    expect(
      await findByTestId('applicationConnectionsListRow-client-without-conn')
    ).toBeInTheDocument();
    expect(await findByTestId('applicationConnectionsCount-client-without-conn')).toHaveTextContent(
      '0'
    );
    expect(queryByTestId('expandRow-client-without-conn')).not.toBeInTheDocument();
    expect(queryByText(/No application connections/)).not.toBeInTheDocument();
  });

  it('excludes clients with zero connections from the flat list view', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          { id: 'client-with-conn', client_name: 'Connected app', resource: 'cluster:elastic' },
          { id: 'client-without-conn', client_name: 'Unused MCP app', resource: 'cluster:elastic' },
        ],
      },
      connections: {
        connections: [{ id: 'conn-1', client_id: 'client-with-conn', resource: 'cluster:elastic' }],
      },
    });

    const { findByText, findByTestId, getByTestId, queryByText } = renderPage(coreStart);

    expect(await findByText('Unused MCP app')).toBeInTheDocument();

    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    expect(await findByTestId('applicationConnectionsListViewRow-conn-1')).toBeInTheDocument();
    expect(queryByText('Unused MCP app')).not.toBeInTheDocument();
  });

  it('hides clients with zero connections when a status filter is applied', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          { id: 'client-with-conn', client_name: 'Connected app', resource: 'cluster:elastic' },
          { id: 'client-without-conn', client_name: 'Unused MCP app', resource: 'cluster:elastic' },
        ],
      },
      connections: {
        connections: [{ id: 'conn-1', client_id: 'client-with-conn', resource: 'cluster:elastic' }],
      },
    });

    const { findByText, findByRole, getByRole, getByText, queryByText } = renderPage(coreStart);

    expect(await findByText('Unused MCP app')).toBeInTheDocument();
    expect(await findByText('Connected app')).toBeInTheDocument();

    fireEvent.click(getByRole('button', { name: /Status Selection/ }));
    fireEvent.click(await findByRole('option', { name: /Connected/ }));

    await waitFor(() => {
      expect(queryByText('Unused MCP app')).not.toBeInTheDocument();
    });
    expect(getByText('Connected app')).toBeInTheDocument();
  }, 15_000);

  it('disables selection for clients with zero connections with an explanatory message', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          { id: 'client-with-conn', client_name: 'Connected app', resource: 'cluster:elastic' },
          { id: 'client-without-conn', client_name: 'Unused MCP app', resource: 'cluster:elastic' },
        ],
      },
      connections: {
        connections: [{ id: 'conn-1', client_id: 'client-with-conn', resource: 'cluster:elastic' }],
      },
    });

    const { findByText, getByLabelText } = renderPage(coreStart);

    expect(await findByText('Unused MCP app')).toBeInTheDocument();

    const emptyClientCheckbox = getByLabelText('This client has no connections yet');
    expect(emptyClientCheckbox).toBeDisabled();
  });

  it('renders clients grouped with their connections', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'My MCP app',
            resource: 'cluster:elastic',
            creation: '2026-04-01T10:00:00.000Z',
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            creation: '2026-04-10T10:00:00.000Z',
          },
          {
            id: 'conn-2',
            client_id: 'client-a',
            name: 'Phone session',
            resource: 'cluster:elastic',
            creation: '2026-04-11T10:00:00.000Z',
            revoked: true,
          },
        ],
      },
    });

    const { findByText, findByTestId, queryByTestId } = renderPage(coreStart);

    expect(await findByText('My MCP app')).toBeInTheDocument();
    const badge = await findByTestId('applicationConnectionsCount-client-a');
    expect(badge).toHaveTextContent('2');
    expect(queryByTestId('revokeClientAction-client-a')).not.toBeInTheDocument();
  });

  it('filters by status without leaking the filter syntax into the free-text search', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          { id: 'client-active', client_name: 'Active app', resource: 'cluster:elastic' },
          { id: 'client-revoked', client_name: 'Revoked app', resource: 'cluster:elastic' },
        ],
      },
      connections: {
        connections: [
          { id: 'conn-a', client_id: 'client-active', resource: 'cluster:elastic' },
          {
            id: 'conn-b',
            client_id: 'client-revoked',
            resource: 'cluster:elastic',
            revoked: true,
          },
        ],
      },
    });

    const { findByText, findByRole, getByRole, getByText, queryByText } = renderPage(coreStart);

    expect(await findByText('Active app')).toBeInTheDocument();
    expect(await findByText('Revoked app')).toBeInTheDocument();

    fireEvent.click(getByRole('button', { name: /Status Selection/ }));
    fireEvent.click(await findByRole('option', { name: /Connected/ }));

    await waitFor(() => {
      expect(queryByText('Revoked app')).not.toBeInTheDocument();
    });
    expect(getByText('Active app')).toBeInTheDocument();
  }, 15_000);

  function setupMixedStatusFixture() {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'Mixed app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-active',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
          {
            id: 'conn-revoked',
            client_id: 'client-a',
            name: 'Desktop session',
            resource: 'cluster:elastic',
            revoked: true,
          },
        ],
      },
    });
  }

  it('filters by "Connected" inside a mixed-status grouped row', async () => {
    setupMixedStatusFixture();
    const { findByRole, findByTestId, findByText, getByRole, getByTestId, queryByText } =
      renderPage(coreStart);

    expect(await findByTestId('applicationConnectionsCount-client-a')).toHaveTextContent('2');

    fireEvent.click(getByRole('button', { name: /Status Selection/ }));
    fireEvent.click(await findByRole('option', { name: /Connected/ }));

    await waitFor(() => {
      expect(getByTestId('applicationConnectionsCount-client-a')).toHaveTextContent('1');
    });
    fireEvent.click(getByTestId('expandRow-client-a'));
    expect(await findByText('Laptop session')).toBeInTheDocument();
    expect(queryByText('Desktop session')).not.toBeInTheDocument();
  }, 15_000);

  it('filters by "Revoked" inside a mixed-status grouped row', async () => {
    setupMixedStatusFixture();
    const { findByRole, findByTestId, findByText, getByRole, getByTestId, queryByText } =
      renderPage(coreStart);

    expect(await findByTestId('applicationConnectionsCount-client-a')).toHaveTextContent('2');

    fireEvent.click(getByRole('button', { name: /Status Selection/ }));
    fireEvent.click(await findByRole('option', { name: /Revoked/ }));

    await waitFor(() => {
      expect(getByTestId('applicationConnectionsCount-client-a')).toHaveTextContent('1');
    });
    fireEvent.click(getByTestId('expandRow-client-a'));
    expect(await findByText('Desktop session')).toBeInTheDocument();
    expect(queryByText('Laptop session')).not.toBeInTheDocument();
  }, 15_000);

  it('renders an "Expired" status for a connection that is expired but not revoked, and keeps it selectable', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-expired',
            client_id: 'client-a',
            name: 'Stale session',
            resource: 'cluster:elastic',
            expired: true,
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    const listView = await findByTestId('applicationConnectionsListView');
    await within(listView).findByText('Stale session');
    expect(within(listView).getByText('Expired')).toBeInTheDocument();

    expect(queryByTestId('applicationConnectionsBulkRevokeButton')).not.toBeInTheDocument();
    const rowCheckbox = within(listView).getByLabelText(/Select connection 'Stale session'/);
    fireEvent.click(rowCheckbox);
    expect(await findByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
      'Revoke 1 connection'
    );

    expect(within(listView).getByTestId('revokeConnection-conn-expired')).toBeInTheDocument();
  });

  it('renders "Revoked" (not "Expired") when a connection is both expired and revoked', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-both',
            client_id: 'client-a',
            name: 'Old session',
            resource: 'cluster:elastic',
            expired: true,
            revoked: true,
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    const listView = await findByTestId('applicationConnectionsListView');
    await within(listView).findByText('Old session');
    expect(within(listView).getAllByText('Revoked').length).toBeGreaterThan(0);
    expect(within(listView).queryByText('Expired')).not.toBeInTheDocument();
  });

  it('filters by "Expired" inside a mixed-status grouped row', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'Mixed app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-active',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
          {
            id: 'conn-expired',
            client_id: 'client-a',
            name: 'Stale session',
            resource: 'cluster:elastic',
            expired: true,
          },
          {
            id: 'conn-revoked',
            client_id: 'client-a',
            name: 'Desktop session',
            resource: 'cluster:elastic',
            revoked: true,
          },
        ],
      },
    });

    const { findByRole, findByTestId, findByText, getByRole, getByTestId, queryByText } =
      renderPage(coreStart);

    expect(await findByTestId('applicationConnectionsCount-client-a')).toHaveTextContent('3');

    fireEvent.click(getByRole('button', { name: /Status Selection/ }));
    fireEvent.click(await findByRole('option', { name: /Expired/ }));

    await waitFor(() => {
      expect(getByTestId('applicationConnectionsCount-client-a')).toHaveTextContent('1');
    });
    fireEvent.click(getByTestId('expandRow-client-a'));
    expect(await findByText('Stale session')).toBeInTheDocument();
    expect(queryByText('Laptop session')).not.toBeInTheDocument();
    expect(queryByText('Desktop session')).not.toBeInTheDocument();
  }, 15_000);

  it('renders the expanded connection table with the Figma-aligned columns (no Scopes, no Select-all)', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'My MCP app',
            resource: 'cluster:elastic',
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            creation: '2026-04-10T10:00:00.000Z',
          },
        ],
      },
    });

    const { findByTestId, findByText, getByTestId, queryByText } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('expandRow-client-a'));

    expect(await findByText('Connection name')).toBeInTheDocument();
    expect(await findByText('Authorization date')).toBeInTheDocument();
    expect(await findByText('Connected')).toBeInTheDocument();
    expect(await findByText('Connected by')).toBeInTheDocument();
    expect(await findByTestId('applicationConnectionConnectedBy-conn-1')).toHaveTextContent('—');
    expect(queryByText('Scopes')).not.toBeInTheDocument();
  });

  it('renders the user display name when "Connected by" is resolved', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'My MCP app',
            resource: 'cluster:elastic',
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            user_id: 'cloud_user_id',
            user: { email: 'ada@example.com', first_name: 'Ada', last_name: 'Lovelace' },
          },
        ],
      },
    });

    const { findByTestId, getByTestId } = renderPage(coreStart);

    await findByTestId('expandRow-client-a');
    fireEvent.click(getByTestId('expandRow-client-a'));

    await waitFor(() => {
      expect(getByTestId('applicationConnectionConnectedBy-conn-1')).toHaveTextContent(
        'ada@example.com'
      );
    });
  });

  it('falls back to the raw user_id when "Connected by" cannot be resolved', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'My MCP app',
            resource: 'cluster:elastic',
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            user_id: 'other_cloud_user_id',
          },
        ],
      },
    });

    const { findByTestId, getByTestId } = renderPage(coreStart);

    await findByTestId('expandRow-client-a');
    fireEvent.click(getByTestId('expandRow-client-a'));

    await waitFor(() => {
      expect(getByTestId('applicationConnectionConnectedBy-conn-1')).toHaveTextContent(
        'other_cloud_user_id'
      );
    });
  });

  it('shows the bulk revoke toolbar when a per-row checkbox is selected', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'My MCP app',
            resource: 'cluster:elastic',
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('expandRow-client-a'));
    const innerTable = await findByTestId('applicationConnectionsChildTable-client-a');
    await findByText('Laptop session');

    expect(queryByTestId('applicationConnectionsBulkRevokeButton')).not.toBeInTheDocument();

    const rowCheckbox = within(innerTable).getByLabelText(/Select connection 'Laptop session'/);
    fireEvent.click(rowCheckbox);

    expect(await findByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
      'Revoke 1 connection'
    );
  });

  it('renders the "Connected by" column in the revoke modal with user resolution', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'urn:elastic:oauth-client:copilot-cli-qa-test',
            resource: 'cluster:elastic',
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            user_id: 'cloud_user_id',
            user: { email: 'ada@example.com', first_name: 'Ada', last_name: 'Lovelace' },
          },
          {
            id: 'conn-2',
            client_id: 'client-a',
            name: 'Desktop session',
            resource: 'cluster:elastic',
            user_id: 'other_cloud_user_id',
          },
          {
            id: 'conn-3',
            client_id: 'client-a',
            name: 'Server session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('urn:elastic:oauth-client:copilot-cli-qa-test');
    fireEvent.click(getByTestId('expandRow-client-a'));

    const revokeLink = await findByTestId('revokeConnection-conn-1');
    fireEvent.click(revokeLink);
    let modal = await findByTestId('applicationConnectionsRevokeModal');
    expect(within(modal).getByText('Connected by')).toBeInTheDocument();
    expect(within(modal).getByText('ada@example.com')).toBeInTheDocument();
    expect(within(modal).getByTestId('revokeClientDetailsPopoverButton-client-a')).toHaveStyle({
      overflowWrap: 'anywhere',
    });
    fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeCancelButton'));

    fireEvent.click(await findByTestId('revokeConnection-conn-2'));
    modal = await findByTestId('applicationConnectionsRevokeModal');
    expect(within(modal).getByText('other_cloud_user_id')).toBeInTheDocument();
    fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeCancelButton'));

    fireEvent.click(await findByTestId('revokeConnection-conn-3'));
    modal = await findByTestId('applicationConnectionsRevokeModal');
    expect(within(modal).getByText('—')).toBeInTheDocument();
  });

  it('opens the confirm modal for a single connection revoke and calls the bulk-revoke API', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'My MCP app',
            resource: 'cluster:elastic',
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });
    coreStart.http.post.mockResolvedValue({
      results: [{ client_id: 'client-a', connection_id: 'conn-1', status: 'revoked' }],
    });

    const { findByText, getByTestId, findByTestId } = renderPage(coreStart);

    await findByText('My MCP app');

    fireEvent.click(getByTestId('expandRow-client-a'));

    const revokeLink = await findByTestId('revokeConnection-conn-1');
    fireEvent.click(revokeLink);

    const modal = await findByTestId('applicationConnectionsRevokeModal');
    fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeConfirmButton'));

    await waitFor(() => {
      expect(coreStart.http.post).toHaveBeenCalledWith(
        '/internal/security/oauth/connections/_bulk_revoke',
        {
          body: JSON.stringify({
            connections: [{ client_id: 'client-a', connection_id: 'conn-1' }],
            reason: undefined,
          }),
        }
      );
    });
  });

  it('renames a connection inline and PATCHes the update endpoint', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });
    coreStart.http.patch.mockResolvedValue({
      id: 'conn-1',
      client_id: 'client-a',
      name: 'Renamed session',
      resource: 'cluster:elastic',
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('expandRow-client-a'));
    await findByText('Laptop session');

    const inlineEdit = getByTestId('inlineEditConnectionName-conn-1');
    fireEvent.click(within(inlineEdit).getByTestId('euiInlineReadModeButton'));

    const input = await findByTestId('inlineEditConnectionNameInput-conn-1');
    fireEvent.change(input, { target: { value: 'Renamed session' } });
    fireEvent.click(getByTestId('inlineEditConnectionNameSave-conn-1'));

    await waitFor(() => {
      expect(coreStart.http.patch).toHaveBeenCalledWith(
        '/internal/security/oauth/clients/client-a/connections/conn-1',
        { body: JSON.stringify({ name: 'Renamed session' }) }
      );
    });
    expect(coreStart.notifications.toasts.addSuccess).toHaveBeenCalledWith({
      title: "Renamed connection to 'Renamed session'",
    });
  });

  it('blocks the inline rename when the input is empty', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('expandRow-client-a'));
    await findByText('Laptop session');

    const inlineEdit = getByTestId('inlineEditConnectionName-conn-1');
    fireEvent.click(within(inlineEdit).getByTestId('euiInlineReadModeButton'));

    const input = await findByTestId('inlineEditConnectionNameInput-conn-1');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(getByTestId('inlineEditConnectionNameSave-conn-1'));

    expect(await findByText(/Connection name cannot be empty/)).toBeInTheDocument();
    expect(coreStart.http.patch).not.toHaveBeenCalled();
  });

  it('blocks the inline rename when the name exceeds the max length', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('expandRow-client-a'));
    await findByText('Laptop session');

    const inlineEdit = getByTestId('inlineEditConnectionName-conn-1');
    fireEvent.click(within(inlineEdit).getByTestId('euiInlineReadModeButton'));

    const input = await findByTestId('inlineEditConnectionNameInput-conn-1');
    fireEvent.change(input, { target: { value: 'a'.repeat(129) } });
    fireEvent.click(getByTestId('inlineEditConnectionNameSave-conn-1'));

    expect(await findByText(/Connection name must be 128 characters or fewer/)).toBeInTheDocument();
    expect(coreStart.http.patch).not.toHaveBeenCalled();
  });

  it('renders the view mode toggle in the search bar with "Group by client" selected by default', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [{ id: 'conn-1', client_id: 'client-a', resource: 'cluster:elastic' }],
      },
    });

    const { findByTestId, queryByTestId } = renderPage(coreStart);

    const toggle = await findByTestId('applicationConnectionsViewModeToggle');
    expect(toggle).toBeInTheDocument();
    expect(within(toggle).getByTestId('applicationConnectionsViewModeGrouped')).toBeInTheDocument();
    expect(within(toggle).getByTestId('applicationConnectionsViewModeList')).toBeInTheDocument();
    expect(await findByTestId('applicationConnectionsInMemoryTable')).toBeInTheDocument();
    expect(queryByTestId('applicationConnectionsListView')).not.toBeInTheDocument();
  });

  it('switches to the flat list view when the user clicks "List view"', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          { id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' },
          { id: 'client-b', client_name: 'Other MCP app', resource: 'cluster:elastic' },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            creation: '2026-04-10T10:00:00.000Z',
          },
          {
            id: 'conn-2',
            client_id: 'client-b',
            name: 'Phone session',
            resource: 'cluster:elastic',
            creation: '2026-04-11T10:00:00.000Z',
          },
        ],
      },
    });

    const { findByText, findByTestId, queryByTestId, getByTestId } = renderPage(coreStart);

    expect(await findByText('My MCP app')).toBeInTheDocument();
    expect(queryByTestId('applicationConnectionsListView')).not.toBeInTheDocument();

    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    expect(await findByTestId('applicationConnectionsListView')).toBeInTheDocument();
    expect(await findByTestId('applicationConnectionsListViewRow-conn-1')).toBeInTheDocument();
    expect(await findByTestId('applicationConnectionsListViewRow-conn-2')).toBeInTheDocument();
    expect(queryByTestId('applicationConnectionsInMemoryTable')).not.toBeInTheDocument();
  });

  it('shows the bulk revoke toolbar when a row is selected in the list view', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            creation: '2026-04-10T10:00:00.000Z',
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    const listView = await findByTestId('applicationConnectionsListView');
    await within(listView).findByText('Laptop session');
    expect(queryByTestId('applicationConnectionsBulkRevokeButton')).not.toBeInTheDocument();

    const rowCheckbox = within(listView).getByLabelText(/Select connection 'Laptop session'/);
    fireEvent.click(rowCheckbox);

    expect(await findByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
      'Revoke 1 connection'
    );
  });

  it('clears the bulk selection after a fully successful bulk revoke', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
          {
            id: 'conn-2',
            client_id: 'client-a',
            name: 'Phone session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });
    coreStart.http.post.mockResolvedValue({
      results: [
        { client_id: 'client-a', connection_id: 'conn-1', status: 'revoked' },
        { client_id: 'client-a', connection_id: 'conn-2', status: 'revoked' },
      ],
    });

    const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('expandRow-client-a'));
    const innerTable = await findByTestId('applicationConnectionsChildTable-client-a');

    fireEvent.click(within(innerTable).getByLabelText(/Select connection 'Laptop session'/));
    fireEvent.click(within(innerTable).getByLabelText(/Select connection 'Phone session'/));

    expect(await findByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
      'Revoke 2 connections'
    );

    fireEvent.click(getByTestId('applicationConnectionsBulkRevokeButton'));
    const modal = await findByTestId('applicationConnectionsRevokeModal');
    fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeConfirmButton'));

    await waitFor(() => {
      expect(queryByTestId('applicationConnectionsBulkRevokeButton')).not.toBeInTheDocument();
    });
  });

  it('keeps only the failed connections selected after a partially successful bulk revoke', async () => {
    setupHttpResponses(coreStart, {
      clients: {
        clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
          {
            id: 'conn-2',
            client_id: 'client-a',
            name: 'Phone session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });
    coreStart.http.post.mockResolvedValue({
      results: [
        { client_id: 'client-a', connection_id: 'conn-1', status: 'revoked' },
        {
          client_id: 'client-a',
          connection_id: 'conn-2',
          status: 'error',
          status_code: 500,
          message: 'boom',
        },
      ],
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('expandRow-client-a'));
    const innerTable = await findByTestId('applicationConnectionsChildTable-client-a');

    fireEvent.click(within(innerTable).getByLabelText(/Select connection 'Laptop session'/));
    fireEvent.click(within(innerTable).getByLabelText(/Select connection 'Phone session'/));

    expect(await findByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
      'Revoke 2 connections'
    );

    fireEvent.click(getByTestId('applicationConnectionsBulkRevokeButton'));
    const modal = await findByTestId('applicationConnectionsRevokeModal');
    fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeConfirmButton'));

    await waitFor(() => {
      expect(getByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
        'Revoke 1 connection'
      );
    });
  });

  it.each([
    {
      resource: 'https://cluster.example.com/api/agent_builder/mcp',
      spaceId: 'default',
      mcpServerUrl: 'https://cluster.example.com/api/agent_builder/mcp',
    },
    {
      resource: 'https://cluster.example.com',
      spaceId: 'engineering',
      mcpServerUrl: 'https://cluster.example.com/s/engineering/api/agent_builder/mcp',
    },
  ])('opens the client details flyout in $spaceId', async ({ resource, spaceId, mcpServerUrl }) => {
    coreStart.http = { ...coreStart.http, spaceId: asSpaceId(spaceId) };
    setupHttpResponses(coreStart, {
      clients: {
        clients: [
          {
            id: 'client-a',
            client_name: 'My MCP app',
            resource,
          },
        ],
      },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'client-a',
            name: 'Laptop session',
            resource,
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('My MCP app');
    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    const listView = await findByTestId('applicationConnectionsListView');
    const link = await within(listView).findByTestId('viewClientDetailsLink-client-a');
    fireEvent.click(link);

    const flyout = await findByTestId('mcpClientDetailsFlyout');
    expect(within(flyout).getByText('My MCP app')).toBeInTheDocument();
    expect(within(flyout).getByText('client-a')).toBeInTheDocument();
    expect(within(flyout).getByText(mcpServerUrl)).toBeInTheDocument();
  });

  it('renders a connection on a non-owned client (absent from the clients list) as its own row', async () => {
    setupHttpResponses(coreStart, {
      clients: { clients: [] },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'non-owned-client',
            client_name: 'Other user app',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });

    const { findByText, findByTestId } = renderPage(coreStart);

    expect(await findByText('Other user app')).toBeInTheDocument();
    expect(
      await findByTestId('applicationConnectionsListRow-non-owned-client')
    ).toBeInTheDocument();
    expect(await findByTestId('applicationConnectionsCount-non-owned-client')).toHaveTextContent(
      '1'
    );
  });

  it('falls back to the client id when a non-owned client has no client_name', async () => {
    setupHttpResponses(coreStart, {
      clients: { clients: [] },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'non-owned-client',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });

    const { findByText } = renderPage(coreStart);

    expect(await findByText('non-owned-client')).toBeInTheDocument();
  });

  it('renders a non-owned client connection in the list view', async () => {
    setupHttpResponses(coreStart, {
      clients: { clients: [] },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'non-owned-client',
            client_name: 'Other user app',
            name: 'Laptop session',
            resource: 'cluster:elastic',
            creation: '2026-04-10T10:00:00.000Z',
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('Other user app');
    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    const listView = await findByTestId('applicationConnectionsListView');
    expect(await findByTestId('applicationConnectionsListViewRow-conn-1')).toBeInTheDocument();
    expect(within(listView).getByText('Other user app')).toBeInTheDocument();
  });

  it('renames a non-owned client connection inline and PATCHes the update endpoint', async () => {
    setupHttpResponses(coreStart, {
      clients: { clients: [] },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'non-owned-client',
            client_name: 'Other user app',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });
    coreStart.http.patch.mockResolvedValue({
      id: 'conn-1',
      client_id: 'non-owned-client',
      client_name: 'Other user app',
      name: 'Renamed session',
      resource: 'cluster:elastic',
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('Other user app');
    fireEvent.click(getByTestId('expandRow-non-owned-client'));
    await findByText('Laptop session');

    const inlineEdit = getByTestId('inlineEditConnectionName-conn-1');
    fireEvent.click(within(inlineEdit).getByTestId('euiInlineReadModeButton'));

    const input = await findByTestId('inlineEditConnectionNameInput-conn-1');
    fireEvent.change(input, { target: { value: 'Renamed session' } });
    fireEvent.click(getByTestId('inlineEditConnectionNameSave-conn-1'));

    await waitFor(() => {
      expect(coreStart.http.patch).toHaveBeenCalledWith(
        '/internal/security/oauth/clients/non-owned-client/connections/conn-1',
        { body: JSON.stringify({ name: 'Renamed session' }) }
      );
    });
  });

  it('revokes a non-owned client connection via the bulk-revoke API', async () => {
    setupHttpResponses(coreStart, {
      clients: { clients: [] },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'non-owned-client',
            client_name: 'Other user app',
            name: 'Laptop session',
            resource: 'cluster:elastic',
          },
        ],
      },
    });
    coreStart.http.post.mockResolvedValue({
      results: [{ client_id: 'non-owned-client', connection_id: 'conn-1', status: 'revoked' }],
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('Other user app');
    fireEvent.click(getByTestId('expandRow-non-owned-client'));

    const revokeLink = await findByTestId('revokeConnection-conn-1');
    fireEvent.click(revokeLink);

    const modal = await findByTestId('applicationConnectionsRevokeModal');
    fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeConfirmButton'));

    await waitFor(() => {
      expect(coreStart.http.post).toHaveBeenCalledWith(
        '/internal/security/oauth/connections/_bulk_revoke',
        {
          body: JSON.stringify({
            connections: [{ client_id: 'non-owned-client', connection_id: 'conn-1' }],
            reason: undefined,
          }),
        }
      );
    });
  });

  it('opens the client details flyout for a non-owned client', async () => {
    const mcpServerUrl = 'https://cluster.example.com/api/agent_builder/mcp';
    setupHttpResponses(coreStart, {
      clients: { clients: [] },
      connections: {
        connections: [
          {
            id: 'conn-1',
            client_id: 'non-owned-client',
            client_name: 'Other user app',
            name: 'Laptop session',
            resource: mcpServerUrl,
          },
        ],
      },
    });

    const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

    await findByText('Other user app');
    fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

    const listView = await findByTestId('applicationConnectionsListView');
    const link = await within(listView).findByTestId('viewClientDetailsLink-non-owned-client');
    fireEvent.click(link);

    const flyout = await findByTestId('mcpClientDetailsFlyout');
    expect(within(flyout).getByText('Other user app')).toBeInTheDocument();
    expect(within(flyout).getByText('non-owned-client')).toBeInTheDocument();
    expect(within(flyout).getByText(mcpServerUrl)).toBeInTheDocument();
  });

  describe('deleting revoked connections', () => {
    function setupMixedStatusClient() {
      setupHttpResponses(coreStart, {
        clients: {
          clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
        },
        connections: {
          connections: [
            {
              id: 'conn-1',
              client_id: 'client-a',
              name: 'Laptop session',
              resource: 'cluster:elastic',
            },
            {
              id: 'conn-2',
              client_id: 'client-a',
              name: 'Desktop session',
              resource: 'cluster:elastic',
              revoked: true,
            },
          ],
        },
      });
    }

    it('narrows a list view select-all to the revocable connections', async () => {
      setupMixedStatusClient();
      coreStart.http.post.mockResolvedValue({
        results: [{ client_id: 'client-a', connection_id: 'conn-1', status: 'revoked' }],
      });

      const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

      await findByText('My MCP app');
      fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

      const listView = await findByTestId('applicationConnectionsListView');
      await within(listView).findByText('Laptop session');

      fireEvent.click(within(listView).getByTestId('checkboxSelectAll'));

      const bulkRevokeButton = await findByTestId('applicationConnectionsBulkRevokeButton');
      expect(bulkRevokeButton).toHaveTextContent('Revoke 1 connection');
      expect(queryByTestId('applicationConnectionsBulkDeleteButton')).not.toBeInTheDocument();

      fireEvent.click(bulkRevokeButton);
      const modal = await findByTestId('applicationConnectionsRevokeModal');
      fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeConfirmButton'));

      await waitFor(() => {
        expect(coreStart.http.post).toHaveBeenCalledWith(
          '/internal/security/oauth/connections/_bulk_revoke',
          {
            body: JSON.stringify({
              connections: [{ client_id: 'client-a', connection_id: 'conn-1' }],
            }),
          }
        );
      });
    });

    it('excludes a fully revoked client from a grouped select-all', async () => {
      setupHttpResponses(coreStart, {
        clients: {
          clients: [
            { id: 'client-a', client_name: 'Mixed app', resource: 'cluster:elastic' },
            { id: 'client-b', client_name: 'Dead app', resource: 'cluster:elastic' },
          ],
        },
        connections: {
          connections: [
            { id: 'conn-1', client_id: 'client-a', name: 'Laptop', resource: 'cluster:elastic' },
            {
              id: 'conn-2',
              client_id: 'client-a',
              name: 'Desktop',
              resource: 'cluster:elastic',
              revoked: true,
            },
            {
              id: 'conn-3',
              client_id: 'client-b',
              name: 'Old',
              resource: 'cluster:elastic',
              revoked: true,
            },
          ],
        },
      });
      coreStart.http.post.mockResolvedValue({
        results: [{ client_id: 'client-a', connection_id: 'conn-1', status: 'revoked' }],
      });

      const { findByText, findByTestId, queryByTestId } = renderPage(coreStart);

      await findByText('Mixed app');
      const groupedTable = await findByTestId('applicationConnectionsInMemoryTable');
      fireEvent.click(within(groupedTable).getByTestId('checkboxSelectAll'));

      const bulkRevokeButton = await findByTestId('applicationConnectionsBulkRevokeButton');
      expect(bulkRevokeButton).toHaveTextContent('Revoke 1 connection');
      expect(queryByTestId('applicationConnectionsBulkDeleteButton')).not.toBeInTheDocument();

      fireEvent.click(bulkRevokeButton);
      const modal = await findByTestId('applicationConnectionsRevokeModal');
      expect(within(modal).queryByText('Old')).not.toBeInTheDocument();
      fireEvent.click(within(modal).getByTestId('applicationConnectionsRevokeConfirmButton'));

      await waitFor(() => {
        expect(coreStart.http.post).toHaveBeenCalledWith(
          '/internal/security/oauth/connections/_bulk_revoke',
          {
            body: JSON.stringify({
              connections: [{ client_id: 'client-a', connection_id: 'conn-1' }],
            }),
          }
        );
      });
    });

    it('offers Delete instead of Revoke on a revoked row and calls the bulk-delete API', async () => {
      setupMixedStatusClient();
      coreStart.http.post.mockResolvedValue({
        results: [{ client_id: 'client-a', connection_id: 'conn-2', status: 'deleted' }],
      });

      const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

      await findByText('My MCP app');
      fireEvent.click(getByTestId('expandRow-client-a'));

      const deleteLink = await findByTestId('deleteConnection-conn-2');
      expect(deleteLink).toHaveTextContent('Delete');
      expect(queryByTestId('revokeConnection-conn-2')).not.toBeInTheDocument();

      fireEvent.click(deleteLink);
      const modal = await findByTestId('applicationConnectionsDeleteModal');
      expect(within(modal).getByText('Permanently delete connection?')).toBeInTheDocument();
      fireEvent.click(within(modal).getByTestId('applicationConnectionsDeleteConfirmButton'));

      await waitFor(() => {
        expect(coreStart.http.post).toHaveBeenCalledWith(
          '/internal/security/oauth/connections/_bulk_delete',
          {
            body: JSON.stringify({
              connections: [{ client_id: 'client-a', connection_id: 'conn-2' }],
            }),
          }
        );
      });
    });

    it('collapses an expanded client row once its last connection is deleted', async () => {
      let remainingConnections = [
        {
          id: 'conn-1',
          client_id: 'client-a',
          name: 'Laptop session',
          resource: 'cluster:elastic',
          revoked: true,
        },
      ];
      coreStart.http.get.mockImplementation(((path: string) => {
        if (path.endsWith('/oauth/clients')) {
          return Promise.resolve({
            clients: [{ id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' }],
          });
        }
        if (path.endsWith('/oauth/connections')) {
          return Promise.resolve({ connections: remainingConnections });
        }
        return Promise.resolve({});
      }) as typeof coreStart.http.get);
      coreStart.http.post.mockImplementation(() => {
        remainingConnections = [];
        return Promise.resolve({
          results: [{ client_id: 'client-a', connection_id: 'conn-1', status: 'deleted' }],
        });
      });

      const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

      await findByText('My MCP app');
      fireEvent.click(getByTestId('expandRow-client-a'));
      expect(await findByTestId('applicationConnectionsChildTable-client-a')).toBeInTheDocument();

      fireEvent.click(await findByTestId('deleteConnection-conn-1'));
      const modal = await findByTestId('applicationConnectionsDeleteModal');
      fireEvent.click(within(modal).getByTestId('applicationConnectionsDeleteConfirmButton'));

      await waitFor(() => {
        expect(queryByTestId('applicationConnectionsChildTable-client-a')).not.toBeInTheDocument();
      });
      expect(queryByTestId('expandRow-client-a')).not.toBeInTheDocument();
      expect(getByTestId('applicationConnectionsCount-client-a')).toHaveTextContent('0');
    });

    it('disables revoked rows once a revoke selection is started in the list view', async () => {
      setupMixedStatusClient();

      const { findByText, findByTestId, getByTestId } = renderPage(coreStart);

      await findByText('My MCP app');
      fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

      const listView = await findByTestId('applicationConnectionsListView');
      await within(listView).findByText('Laptop session');

      // Both statuses are selectable until the first row picks the mode.
      expect(within(listView).getByLabelText(/Select connection 'Desktop session'/)).toBeEnabled();

      fireEvent.click(within(listView).getByLabelText(/Select connection 'Laptop session'/));

      expect(await findByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
        'Revoke 1 connection'
      );
      expect(
        within(listView).getByLabelText(
          'This connection is already revoked. Clear your selection to delete it instead.'
        )
      ).toBeDisabled();
    });

    it('disables connected rows once a delete selection is started and bulk deletes', async () => {
      setupMixedStatusClient();
      coreStart.http.post.mockResolvedValue({
        results: [{ client_id: 'client-a', connection_id: 'conn-2', status: 'deleted' }],
      });

      const { findByText, findByTestId, getByTestId, queryByTestId } = renderPage(coreStart);

      await findByText('My MCP app');
      fireEvent.click(getByTestId('applicationConnectionsViewModeList'));

      const listView = await findByTestId('applicationConnectionsListView');
      await within(listView).findByText('Desktop session');

      fireEvent.click(within(listView).getByLabelText(/Select connection 'Desktop session'/));

      const bulkDeleteButton = await findByTestId('applicationConnectionsBulkDeleteButton');
      expect(bulkDeleteButton).toHaveTextContent('Delete 1 connection');
      expect(queryByTestId('applicationConnectionsBulkRevokeButton')).not.toBeInTheDocument();
      expect(
        within(listView).getByLabelText(
          'Only revoked connections can be deleted. Clear your selection to revoke this one instead.'
        )
      ).toBeDisabled();

      fireEvent.click(bulkDeleteButton);
      const modal = await findByTestId('applicationConnectionsDeleteModal');
      fireEvent.click(within(modal).getByTestId('applicationConnectionsDeleteConfirmButton'));

      await waitFor(() => {
        expect(coreStart.http.post).toHaveBeenCalledWith(
          '/internal/security/oauth/connections/_bulk_delete',
          {
            body: JSON.stringify({
              connections: [{ client_id: 'client-a', connection_id: 'conn-2' }],
            }),
          }
        );
      });
      await waitFor(() => {
        expect(queryByTestId('applicationConnectionsBulkDeleteButton')).not.toBeInTheDocument();
      });
    });

    it('keeps a mixed-status client row on revoke and disables the fully revoked client row', async () => {
      setupHttpResponses(coreStart, {
        clients: {
          clients: [
            { id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' },
            { id: 'client-b', client_name: 'Retired app', resource: 'cluster:elastic' },
          ],
        },
        connections: {
          connections: [
            {
              id: 'conn-1',
              client_id: 'client-a',
              name: 'Laptop session',
              resource: 'cluster:elastic',
            },
            {
              id: 'conn-2',
              client_id: 'client-b',
              name: 'Retired session',
              resource: 'cluster:elastic',
              revoked: true,
            },
          ],
        },
      });

      const { findByText, findByTestId, getByLabelText } = renderPage(coreStart);

      await findByText('My MCP app');

      fireEvent.click(getByLabelText("Select all connections for client 'My MCP app'"));

      expect(await findByTestId('applicationConnectionsBulkRevokeButton')).toHaveTextContent(
        'Revoke 1 connection'
      );
      expect(getByLabelText('All connections for this client are already revoked')).toBeDisabled();
    });

    it('starts a delete selection from a fully revoked client row and disables the others', async () => {
      setupHttpResponses(coreStart, {
        clients: {
          clients: [
            { id: 'client-a', client_name: 'My MCP app', resource: 'cluster:elastic' },
            { id: 'client-b', client_name: 'Retired app', resource: 'cluster:elastic' },
          ],
        },
        connections: {
          connections: [
            {
              id: 'conn-1',
              client_id: 'client-a',
              name: 'Laptop session',
              resource: 'cluster:elastic',
            },
            {
              id: 'conn-2',
              client_id: 'client-b',
              name: 'Retired session',
              resource: 'cluster:elastic',
              revoked: true,
            },
          ],
        },
      });

      const { findByText, findByTestId, getByLabelText } = renderPage(coreStart);

      await findByText('Retired app');

      fireEvent.click(getByLabelText("Select all connections for client 'Retired app'"));

      expect(await findByTestId('applicationConnectionsBulkDeleteButton')).toHaveTextContent(
        'Delete 1 connection'
      );
      expect(getByLabelText('This client has no revoked connections to delete')).toBeDisabled();
    });
  });
});
