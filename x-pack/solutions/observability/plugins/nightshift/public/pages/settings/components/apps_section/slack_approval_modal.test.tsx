/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { MemoryRouter } from 'react-router-dom';
import { Route } from '@kbn/shared-ux-router';
import { SlackApprovalModal } from './slack_approval_modal';

const mockBindAll = jest.fn();
const mockBindings = jest.fn();
const mockChannels = jest.fn();
jest.mock('../../../../data/relay_apps/use_relay_app_bindings', () => ({
  useBindChannels: () => ({ bindAll: mockBindAll, isLoading: false }),
  useAllRelayAppBindings: () => ({ bindings: mockBindings() }),
  useAvailableChannels: () => ({ channels: mockChannels() }),
}));
jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { http: { basePath: { get: () => '/s/base' } } } }),
}));

const workspace = { tenantKey: 'T0123ABC', name: 'Acme' };
const link = (query: string) => `/settings/general?${query}`;
const valid = 'slackTeamId=T0123ABC&slackChannelId=C0123456789&slackChannelName=alerts';

const renderModal = (url: string, canEdit = true) => {
  let search = '';
  render(
    <I18nProvider>
      <MemoryRouter initialEntries={[url]}>
        <SlackApprovalModal canEdit={canEdit} workspace={workspace} />
        <Route
          render={({ location }) => {
            search = location.search;
            return null;
          }}
        />
      </MemoryRouter>
    </I18nProvider>
  );
  return { getSearch: () => search };
};

describe('SlackApprovalModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBindings.mockReturnValue([]);
    mockChannels.mockReturnValue([]);
    mockBindAll.mockResolvedValue([]);
  });

  it('renders nothing without link params', () => {
    renderModal('/settings/general?origin=x');
    expect(screen.queryByTestId('nightshiftSlackApprovalModal')).not.toBeInTheDocument();
  });

  it('prefills without binding, then connects on explicit confirm and clears only the link', async () => {
    mockChannels.mockReturnValue([{ channel: 'C0123456789', displayName: 'real-alerts' }]);
    const { getSearch } = renderModal(link(`${valid}&origin=x`));

    const modal = screen.getByTestId('nightshiftSlackApprovalModal');
    expect(modal).toHaveTextContent('#real-alerts');
    expect(modal).toHaveTextContent('C0123456789');
    expect(modal).toHaveTextContent('Acme');
    expect(modal).toHaveTextContent(`${window.location.host}/s/base`);
    expect(mockBindAll).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('nightshiftSlackApprovalConfirm'));
    expect(mockBindAll).toHaveBeenCalledWith([{ channelId: 'C0123456789', label: '#real-alerts' }]);
    await waitFor(() => expect(getSearch()).toBe('?origin=x'));
  });

  it('labels a name it cannot verify and clears the link on cancel without binding', () => {
    const { getSearch } = renderModal(link(valid));

    expect(screen.getByTestId('nightshiftSlackApprovalModal')).toHaveTextContent(
      '#alerts (name from the link, not verified)'
    );
    fireEvent.click(screen.getByTestId('nightshiftSlackApprovalCancel'));
    expect(mockBindAll).not.toHaveBeenCalled();
    expect(getSearch()).toBe('');
  });

  it.each([
    ['a malformed channel ID', 'slackTeamId=T0123ABC&slackChannelId=nope', true, 'invalid'],
    ['a missing team', 'slackChannelId=C0123456789', true, 'invalid'],
    [
      'another workspace',
      'slackTeamId=TOTHER99&slackChannelId=C0123456789',
      true,
      'wrongWorkspace',
    ],
    ['no edit permission', valid, false, 'noPermission'],
  ])('blocks confirming for %s', (_label, query, canEdit, blocker) => {
    renderModal(link(query), canEdit);

    expect(screen.getByTestId(`nightshiftSlackApprovalBlocked-${blocker}`)).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSlackApprovalConfirm')).toBeDisabled();
  });

  it('blocks a channel that is already connected', () => {
    mockBindings.mockReturnValue([{ channel: 'C0123456789' }]);
    renderModal(link(valid));

    expect(screen.getByTestId('nightshiftSlackApprovalBlocked-alreadyConnected')).toBeVisible();
    expect(screen.getByTestId('nightshiftSlackApprovalConfirm')).toBeDisabled();
  });

  it('keeps the dialog open and explains a conflict from the bind', async () => {
    mockBindAll.mockResolvedValue([
      {
        channelId: 'C0123456789',
        label: '#alerts',
        failure: { reason: 'channel_taken', message: '' },
      },
    ]);
    const { getSearch } = renderModal(link(valid));

    fireEvent.click(screen.getByTestId('nightshiftSlackApprovalConfirm'));
    expect(await screen.findByTestId('nightshiftSlackApprovalFailure')).toHaveTextContent(
      'already connected to another project'
    );
    expect(getSearch()).not.toBe('');
  });
});
