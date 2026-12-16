/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { I18nProvider } from '@kbn/i18n-react';
import type { SlackChannelBinding } from '@kbn/elastic-apps-common';
import {
  useAvailableChannels,
  useBindChannels,
  useUnbindChannel,
  useUnbindChannels,
} from '../../../../data/relay_apps/use_relay_app_bindings';

// Mock the hooks that depend on Kibana context — keep the component under test
// isolated so we can drive its UI purely through controlled bindings.
jest.mock('../../../../data/relay_apps/use_relay_app_bindings', () => ({
  ...jest.requireActual('../../../../data/relay_apps/use_relay_app_bindings'),
  useAvailableChannels: jest.fn(),
  useAllRelayAppBindings: () => mockUseAllRelayAppBindings(),
  useBindChannels: jest.fn(),
  useUnbindChannel: jest.fn(),
  useUnbindChannels: jest.fn(),
}));
jest.mock('./slack_approval_modal', () => ({ SlackApprovalModal: () => null }));
const mockUseChannelRules = jest.fn();
jest.mock('../../../../data/relay_apps/use_channel_rules', () => ({
  useChannelRules: () => mockUseChannelRules(),
  useSaveChannelRules: () => ({ save: jest.fn(), isLoading: false }),
}));
const mockUseFetchAutomations = jest.fn();
const mockUseAllRelayAppBindings = jest.fn();
jest.mock('../../../../data/automations/use_automations', () => ({
  useFetchAutomations: () => mockUseFetchAutomations(),
}));
const mockDisconnectWorkspace = jest.fn().mockResolvedValue(undefined);
const mockConnectWorkspace = jest.fn().mockResolvedValue(undefined);
const mockConfirmWorkspace = jest.fn().mockResolvedValue(undefined);
const mockRetryStatusRequest = jest.fn();
const mockUseRelayAppConnection = jest.fn();
jest.mock('./use_relay_app_connection', () => ({
  useRelayAppConnection: () => mockUseRelayAppConnection(),
  RELAY_APP_CONNECTION_STATUS_QUERY_KEY: ['relayAppConnectionStatus'],
}));

const mockUseAvailableChannels = useAvailableChannels as jest.MockedFunction<
  typeof useAvailableChannels
>;
const mockUseBindChannels = useBindChannels as jest.MockedFunction<typeof useBindChannels>;
const mockUseUnbindChannel = useUnbindChannel as jest.MockedFunction<typeof useUnbindChannel>;
const mockUseUnbindChannels = useUnbindChannels as jest.MockedFunction<typeof useUnbindChannels>;

// SlackChannelsSection pulls the connection state and the bindings together.
// eslint-disable-next-line @kbn/compat/typescript-no-var-requires
const { SlackChannelsSection } = require('.');

const bindChannels = jest.fn().mockResolvedValue([]);
const refetchChannels = jest.fn();

const availableChannels = (
  channels: Array<{ channel: string; displayName: string; requiresJoin?: boolean }>,
  isTruncated = false,
  canAutojoin = false
) =>
  mockUseAvailableChannels.mockImplementation(({ autojoin } = {}) => ({
    channels: autojoin ? channels : channels.filter(({ requiresJoin }) => !requiresJoin),
    canAutojoin,
    isPreviousList: false,
    isLoading: false,
    isFetching: false,
    isError: false,
    isTruncated,
    refetch: refetchChannels,
  }));
const unbindChannel = jest.fn().mockResolvedValue(undefined);
const unbindChannels = jest.fn().mockResolvedValue([]);

const connected = () => ({
  isLoading: false,
  hasStatusRequestError: false,
  available: true,
  status: 'connected',
  error: undefined,
  isMutating: false,
  retryStatusRequest: mockRetryStatusRequest,
  connect: mockConnectWorkspace,
  confirm: mockConfirmWorkspace,
  disconnect: mockDisconnectWorkspace,
});

function makeBindings(bindings: SlackChannelBinding[]) {
  mockUseAllRelayAppBindings.mockReturnValue({
    bindings,
    isLoading: false,
    isError: false,
    isComplete: true,
  });
  mockUseBindChannels.mockReturnValue({ bindAll: bindChannels, isLoading: false });
  mockUseUnbindChannel.mockReturnValue({ unbind: unbindChannel, isLoading: false });
  mockUseUnbindChannels.mockReturnValue({ unbindAll: unbindChannels, isLoading: false });
}

function setup(canEdit = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const ui = () => (
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <SlackChannelsSection canEdit={canEdit} />
      </QueryClientProvider>
    </I18nProvider>
  );
  const view = render(ui());
  return { ...view, rerenderSection: () => view.rerender(ui()) };
}

const openWorkspaceDisconnect = async () => {
  fireEvent.click(await screen.findByTestId('streamsSlackAppWorkspaceMenuButton'));
  fireEvent.click(await screen.findByTestId('streamsSlackAppDisconnectButton'));
};

const openConnectChannel = async () => {
  fireEvent.click(await screen.findByTestId('streamsSlackAppOpenConnectChannelButton'));
  const combo = await screen.findByTestId('streamsSlackAppChannelIdInput');
  return within(combo).getByTestId('comboBoxSearchInput');
};

const enterChannel = (input: HTMLElement, value: string) => {
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
};

const noRules = {
  rules: [],
  revision: '',
  canAutojoin: false,
  isUnsupported: false,
  isLoading: false,
  isError: false,
  refetch: jest.fn(),
};

describe('SlackChannelsSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    availableChannels([]);
    mockUseRelayAppConnection.mockReturnValue(connected());
    mockUseFetchAutomations.mockReturnValue({ data: undefined });
    mockUseChannelRules.mockReturnValue({ ...noRules, isUnsupported: true });
    makeBindings([]);
  });

  describe('when a workspace is awaiting confirmation', () => {
    const mockPendingConfirmation = (workspace: {
      tenantKey: string;
      name?: string;
      url?: string;
    }) =>
      mockUseRelayAppConnection.mockReturnValue({
        ...connected(),
        status: 'pending_confirmation',
        workspace,
      });

    it('shows the workspace URL, name, and team ID, and hides the channel controls', () => {
      mockPendingConfirmation({
        tenantKey: 'T0123ABC',
        name: 'Acme',
        url: 'https://acme.slack.com/',
      });
      setup();

      const callout = screen.getByTestId('streamsSlackAppConfirmWorkspace');
      expect(callout).toHaveTextContent('https://acme.slack.com/');
      expect(callout).toHaveTextContent('Acme');
      expect(callout).toHaveTextContent('T0123ABC');
      expect(screen.queryByTestId('streamsSlackAppChannelIdInput')).not.toBeInTheDocument();
      expect(screen.queryByTestId('streamsSlackAppWorkspaceMenuButton')).not.toBeInTheDocument();
    });

    it('still shows the team ID when the Relay reports no name or URL', () => {
      mockPendingConfirmation({ tenantKey: 'T0123ABC' });
      setup();

      expect(screen.getByTestId('streamsSlackAppConfirmWorkspace')).toHaveTextContent('T0123ABC');
    });

    it('confirms the workspace that was shown', () => {
      mockPendingConfirmation({ tenantKey: 'T0123ABC', url: 'https://acme.slack.com/' });
      setup();

      fireEvent.click(screen.getByTestId('streamsSlackAppConfirmWorkspaceButton'));
      expect(mockConfirmWorkspace).toHaveBeenCalledWith('T0123ABC');
    });

    it('rejects the workspace by disconnecting it', () => {
      mockPendingConfirmation({ tenantKey: 'T0123ABC', url: 'https://acme.slack.com/' });
      setup();

      fireEvent.click(screen.getByTestId('streamsSlackAppRejectWorkspaceButton'));
      expect(mockDisconnectWorkspace).toHaveBeenCalledWith('T0123ABC');
      expect(mockConfirmWorkspace).not.toHaveBeenCalled();
    });

    it('disables confirm and reject when canEdit is false', () => {
      mockPendingConfirmation({ tenantKey: 'T0123ABC' });
      setup(false);

      expect(screen.getByTestId('streamsSlackAppConfirmWorkspaceButton')).toBeDisabled();
      expect(screen.getByTestId('streamsSlackAppRejectWorkspaceButton')).toBeDisabled();
    });
  });

  it('renders nothing while the status is loading', () => {
    mockUseRelayAppConnection.mockReturnValue({ ...connected(), isLoading: true });

    setup();

    expect(screen.queryByTestId('nightshiftSlackChannelsSection')).not.toBeInTheDocument();
  });

  it('renders nothing when the Slack App is unavailable in this deployment', () => {
    mockUseRelayAppConnection.mockReturnValue({
      ...connected(),
      available: false,
      status: 'not_connected',
    });

    setup();

    expect(screen.queryByTestId('nightshiftSlackChannelsSection')).not.toBeInTheDocument();
  });

  it('shows a retry when the status request failed, instead of hiding the section', () => {
    mockUseRelayAppConnection.mockReturnValue({
      ...connected(),
      hasStatusRequestError: true,
      available: false,
      status: 'not_connected',
    });

    setup();

    expect(screen.getByTestId('nightshiftSlackStatusError')).toHaveTextContent(
      'Unable to check the Slack App status'
    );
    expect(screen.queryByTestId('streamsSlackAppConnectButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSlackConnectedBadge')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('nightshiftSlackStatusRetryButton'));
    expect(mockRetryStatusRequest).toHaveBeenCalledTimes(1);
  });

  it('offers to connect Slack when no workspace is connected', () => {
    mockUseRelayAppConnection.mockReturnValue({ ...connected(), status: 'not_connected' });

    setup();

    expect(screen.getByTestId('nightshiftSlackChannelsSection')).toHaveTextContent(
      'Connect Slack to @Elastic'
    );
    expect(screen.getByTestId('streamsSlackAppPrivateChannelsNote')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSlackConnectedBadge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamsSlackAppChannelIdInput')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('streamsSlackAppConnectButton'));
    expect(mockConnectWorkspace).toHaveBeenCalledTimes(1);
  });

  it('disables connect when canEdit is false', () => {
    mockUseRelayAppConnection.mockReturnValue({ ...connected(), status: 'not_connected' });

    setup(false);

    expect(screen.getByTestId('streamsSlackAppConnectButton')).toBeDisabled();
  });

  it('lets the user cancel while authorization is in progress', () => {
    mockUseRelayAppConnection.mockReturnValue({ ...connected(), status: 'oauth_in_progress' });

    setup();

    expect(screen.getByTestId('nightshiftSlackChannelsSection')).toHaveTextContent(
      'Waiting for authorization'
    );
    fireEvent.click(screen.getByTestId('streamsSlackAppCancelButton'));
    expect(mockDisconnectWorkspace).toHaveBeenCalledTimes(1);
  });

  it('shows the channels with a connected badge once the workspace is connected', async () => {
    makeBindings([{ channel: 'C123', status: 'bound_to_self' }]);
    setup();

    expect(screen.getByTestId('nightshiftSlackConnectedBadge')).toHaveTextContent('Connected');
    expect(await screen.findByTestId('streamsSlackAppOpenConnectChannelButton')).toBeEnabled();
    expect(screen.getByText('C123')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsSlackAppConnectButton')).not.toBeInTheDocument();
  });

  it.each([
    ['who connected it', 'alice', 'acme-corp.slack.com · Connected by alice on Oct 19, 2026'],
    [
      'only the date when the install had no username',
      undefined,
      'acme-corp.slack.com · Connected on Oct 19, 2026',
    ],
  ])(
    'shows the workspace name, host and %s in the badge tooltip',
    async (_label, createdBy, tip) => {
      mockUseRelayAppConnection.mockReturnValue({
        ...connected(),
        workspace: {
          tenantKey: 'T0123ABC',
          name: 'Acme Corp',
          url: 'https://acme-corp.slack.com/',
        },
        createdBy,
        createdAt: '2026-10-19T12:00:00.000Z',
      });
      setup();

      const badge = screen.getByTestId('nightshiftSlackConnectedBadge');
      expect(badge).toHaveTextContent('Acme Corp');
      fireEvent.mouseOver(badge);
      expect(await screen.findByTestId('nightshiftSlackWorkspaceTooltip')).toHaveTextContent(tip);
    }
  );

  it('connects a pasted channel id as a padlock chip, by its id only', async () => {
    availableChannels([{ channel: 'C0ALERTS01', displayName: 'alerts' }]);
    setup();

    const input = await openConnectChannel();
    const bindBtn = screen.getByTestId('streamsSlackAppBindChannelButton');

    // Empty input keeps the button disabled.
    expect(bindBtn).toBeDisabled();
    expect(screen.getByTestId('streamsSlackAppAutojoinCheckbox')).toBeDisabled();
    expect(screen.getByTestId('streamsSlackAppAutojoinUnavailable')).toHaveTextContent(
      'Invite @Elastic to each channel in Slack instead.'
    );
    expect(screen.getByTestId('streamsSlackAppAutojoinUnavailable')).not.toHaveTextContent(
      /reauthoriz/i
    );

    fireEvent.click(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    enterChannel(input, '  C0123456789  ');
    // An open list would cover Connect.
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    const chip = screen.getByTestId('euiComboBoxPill');
    expect(chip).toHaveTextContent('Private channelC0123456789');
    // Click telemetry collects the remove button's aria-label.
    expect(within(chip).getByRole('button')).toHaveAttribute(
      'aria-label',
      'Remove channel 1 from selection'
    );
    expect(bindBtn).toHaveTextContent('Connect (1)');

    fireEvent.click(bindBtn);
    expect(bindChannels).toHaveBeenCalledWith([{ channelId: 'C0123456789', label: 'C0123456789' }]);

    await waitFor(() =>
      expect(screen.queryByTestId('streamsSlackAppConnectChannelModal')).not.toBeInTheDocument()
    );
  });

  it('connects a typed channel id without pressing Enter first', async () => {
    setup();

    const input = await openConnectChannel();
    fireEvent.change(input, { target: { value: 'C0123456789' } });

    fireEvent.click(screen.getByTestId('streamsSlackAppBindChannelButton'));
    expect(bindChannels).toHaveBeenCalledWith([{ channelId: 'C0123456789', label: 'C0123456789' }]);
  });

  it('connects picked and pasted channels together, naming a pasted public channel', async () => {
    availableChannels([
      { channel: 'C0ALERTS01', displayName: 'alerts' },
      { channel: 'C0OPS00001', displayName: 'ops' },
    ]);
    setup();

    const input = await openConnectChannel();
    fireEvent.click(input);
    fireEvent.click(await screen.findByRole('option', { name: '#alerts' }));
    enterChannel(input, 'C0OPS00001');
    enterChannel(input, 'G0123456789');

    fireEvent.click(screen.getByTestId('streamsSlackAppBindChannelButton'));
    expect(bindChannels).toHaveBeenCalledWith([
      { channelId: 'C0ALERTS01', label: '#alerts' },
      { channelId: 'C0OPS00001', label: '#ops' },
      { channelId: 'G0123456789', label: 'G0123456789' },
    ]);
  });

  it('joins only the channels that need it once opted in, and drops them on opt out', async () => {
    availableChannels(
      [
        { channel: 'C0ALERTS01', displayName: 'alerts' },
        { channel: 'C0OPEN0001', displayName: 'open', requiresJoin: true },
      ],
      false,
      true
    );
    setup();

    const input = await openConnectChannel();
    const checkbox = screen.getByTestId('streamsSlackAppAutojoinCheckbox');
    expect(checkbox).not.toBeChecked();
    fireEvent.click(input);
    expect(screen.queryByRole('option', { name: /#open/ })).not.toBeInTheDocument();

    fireEvent.click(checkbox);
    fireEvent.click(await screen.findByRole('option', { name: /#open.*Will join/ }));
    enterChannel(input, 'C0PRIVATE01');
    enterChannel(input, 'C0ALERTS01');
    const bindBtn = screen.getByTestId('streamsSlackAppBindChannelButton');
    expect(bindBtn).toHaveTextContent('Join and connect (3)');
    const summary = screen.getByTestId('streamsSlackAppAutojoinSummary');
    expect(summary).toHaveTextContent(
      'will try to join public channels in this selection of 3 channels'
    );
    expect(summary).toHaveTextContent('1 channel isn’t in the list and may be private');
    expect(screen.getByTestId('streamsSlackAppAutojoinPrivateHelp')).toHaveTextContent(
      'Private channels require an invitation. Invite @Elastic to the channel in Slack and uncheck this option'
    );

    fireEvent.click(bindBtn);
    expect(bindChannels).toHaveBeenCalledWith([
      { channelId: 'C0OPEN0001', label: '#open', autojoin: true },
      { channelId: 'C0PRIVATE01', label: 'C0PRIVATE01', autojoin: true },
      { channelId: 'C0ALERTS01', label: '#alerts' },
    ]);
  });

  it('sends autojoin for a pasted ID missing from a cut-short list', async () => {
    availableChannels([{ channel: 'C0ALERTS01', displayName: 'alerts' }], true, true);
    setup();

    const input = await openConnectChannel();
    fireEvent.click(screen.getByTestId('streamsSlackAppAutojoinCheckbox'));
    enterChannel(input, 'C0UNKNOWN01');
    expect(screen.getByTestId('streamsSlackAppAutojoinSummary')).toHaveTextContent(
      'will try to join this channel if it’s public'
    );
    fireEvent.click(screen.getByTestId('streamsSlackAppBindChannelButton'));

    expect(bindChannels).toHaveBeenCalledWith([
      { channelId: 'C0UNKNOWN01', label: 'C0UNKNOWN01', autojoin: true },
    ]);
  });

  it('drops join-only picks on opt out, keeps pasted IDs, and sends no autojoin', async () => {
    availableChannels(
      [{ channel: 'C0OPEN0001', displayName: 'open', requiresJoin: true }],
      false,
      true
    );
    setup();

    const input = await openConnectChannel();
    const checkbox = screen.getByTestId('streamsSlackAppAutojoinCheckbox');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.click(checkbox);
    fireEvent.click(input);
    fireEvent.click(await screen.findByRole('option', { name: /#open.*Will join/ }));
    enterChannel(input, 'C0PRIVATE01');
    const bindBtn = screen.getByTestId('streamsSlackAppBindChannelButton');
    expect(bindBtn).toHaveTextContent('Join and connect (2)');

    fireEvent.click(checkbox);
    expect(bindBtn).toHaveTextContent('Connect (1)');
    fireEvent.click(bindBtn);
    expect(bindChannels).toHaveBeenCalledWith([{ channelId: 'C0PRIVATE01', label: 'C0PRIVATE01' }]);
  });

  it('explains join failures with invite help, not reauthorization', async () => {
    availableChannels([]);
    bindChannels.mockResolvedValueOnce([
      {
        channelId: 'C0OPEN0001',
        label: '#open',
        failure: { reason: 'channel_not_joinable', message: 'ignored' },
      },
      {
        channelId: 'C0OPEN0002',
        label: '#other',
        failure: { reason: 'join_permission_required', message: 'ignored' },
      },
    ]);
    setup();

    const input = await openConnectChannel();
    enterChannel(input, 'C0OPEN0001');
    enterChannel(input, 'C0OPEN0002');
    fireEvent.click(screen.getByTestId('streamsSlackAppBindChannelButton'));

    const failure = await screen.findByTestId('streamsSlackAppBindFailure');
    expect(failure).toHaveTextContent('#open: @Elastic can’t join this channel automatically');
    expect(failure).toHaveTextContent('#other: Automatic joining isn’t permitted');
    expect(failure).toHaveTextContent('Invite @Elastic to the channel in Slack');
    expect(failure).toHaveTextContent('uncheck automatic joining');
    expect(failure).not.toHaveTextContent(/disconnect|reconnect|reauthoriz/i);
  });

  it('tells the user to contact the owner of the project a channel is connected to', async () => {
    availableChannels([]);
    bindChannels.mockResolvedValueOnce([
      {
        channelId: 'C0TAKEN001',
        label: 'C0TAKEN001',
        failure: { reason: 'channel_taken', message: 'ignored' },
      },
    ]);
    setup();

    const input = await openConnectChannel();
    enterChannel(input, 'C0TAKEN001');
    fireEvent.click(screen.getByTestId('streamsSlackAppBindChannelButton'));

    expect(await screen.findByTestId('streamsSlackAppBindFailure')).toHaveTextContent(
      'Contact the owner of the connected project'
    );
  });

  it('keeps only the failed channels selected and explains each reason', async () => {
    availableChannels([
      { channel: 'C0ALERTS01', displayName: 'alerts' },
      { channel: 'C0OPS00001', displayName: 'ops' },
    ]);
    bindChannels.mockResolvedValueOnce([
      {
        channelId: 'C0OPS00001',
        label: '#ops',
        failure: { reason: 'not_a_member', message: 'ignored' },
      },
      {
        channelId: 'G0123456789',
        label: 'G0123456789',
        failure: { reason: 'private_channel_access_required', message: 'ignored' },
      },
    ]);
    const { rerenderSection } = setup();

    const input = await openConnectChannel();
    enterChannel(input, 'C0ALERTS01');
    enterChannel(input, 'C0OPS00001');
    enterChannel(input, 'G0123456789');
    fireEvent.click(screen.getByTestId('streamsSlackAppBindChannelButton'));

    const failure = await screen.findByTestId('streamsSlackAppBindFailure');
    expect(failure).toHaveTextContent('2 channels couldn’t be connected');
    expect(failure).toHaveTextContent('#ops: Invite @Elastic to the channel');
    expect(failure).toHaveTextContent('G0123456789: Private channels need private channel access');
    expect(screen.getByTestId('streamsSlackAppConnectChannelModal')).toBeInTheDocument();
    expect(screen.getAllByTestId('euiComboBoxPill').map(({ textContent }) => textContent)).toEqual([
      '#ops',
      expect.stringContaining('G0123456789'),
    ]);
    expect(screen.getByTestId('streamsSlackAppBindChannelButton')).toHaveTextContent('Connect (2)');

    // The bindings still lack #alerts here, as after a failed refetch.
    fireEvent.click(input);
    expect(screen.queryByRole('option', { name: '#alerts' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove channel 2 from selection' }));
    expect(screen.getByTestId('streamsSlackAppBindFailure')).toHaveTextContent(
      'Invite @Elastic to the channel'
    );

    // A fresh list wins, here one where #alerts was disconnected elsewhere in the meantime.
    makeBindings([]);
    rerenderSection();
    fireEvent.click(input);
    expect(screen.getByRole('option', { name: '#alerts' })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'C0NEW00001' } });
    expect(screen.queryByTestId('streamsSlackAppBindFailure')).not.toBeInTheDocument();
  });

  it('reopens the list when the still-focused field is clicked after Enter', async () => {
    availableChannels([{ channel: 'C0ALERTS01', displayName: 'alerts' }]);
    setup();

    const input = await openConnectChannel();
    enterChannel(input, 'C0123456789');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('rejects a pasted id that is already connected without counting it', async () => {
    makeBindings([{ channel: 'C0OPS00999', displayName: 'ops', status: 'bound_to_self' }]);
    setup();

    const input = await openConnectChannel();
    enterChannel(input, 'G0123456789');
    enterChannel(input, 'C0OPS00999');

    expect(screen.getByTestId('streamsSlackAppChannelInputHelp')).toHaveTextContent(
      'already connected'
    );
    expect(screen.getAllByTestId('euiComboBoxPill')).toHaveLength(1);
    expect(screen.queryByText(/Connect channel ID|match any options/)).not.toBeInTheDocument();
    const bindBtn = screen.getByTestId('streamsSlackAppBindChannelButton');
    expect(bindBtn).toBeDisabled();
    expect(bindBtn).toHaveTextContent('Connect (1)');
  });

  it('reopens the list on focus after leaving the field turned a typed id into a chip', async () => {
    availableChannels([{ channel: 'C0ALERTS01', displayName: 'alerts' }]);
    setup();

    const input = await openConnectChannel();
    fireEvent.change(input, { target: { value: 'C0123456789' } });
    fireEvent.blur(input);
    expect(screen.getByTestId('euiComboBoxPill')).toHaveTextContent('C0123456789');

    fireEvent.focus(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('does not bind while text that is no channel is being typed', async () => {
    availableChannels([{ channel: 'C0456', displayName: 'alerts' }]);
    setup();

    const input = await openConnectChannel();
    fireEvent.click(input);
    fireEvent.click(await screen.findByRole('option', { name: '#alerts' }));
    const bindBtn = screen.getByTestId('streamsSlackAppBindChannelButton');
    expect(bindBtn).toBeEnabled();

    fireEvent.change(input, { target: { value: '#nomatch' } });
    expect(bindBtn).toBeDisabled();
    expect(screen.getByText(/Enter a channel ID such as/)).toBeInTheDocument();
    expect(screen.queryByText(/Search public channels/)).not.toBeInTheDocument();
  });

  it('does not flag a name search that matches an available channel', async () => {
    availableChannels([{ channel: 'C0456', displayName: 'alerts' }]);
    setup();

    const input = await openConnectChannel();
    fireEvent.change(input, { target: { value: 'ale' } });

    expect(screen.getByTestId('streamsSlackAppChannelInputHelp')).not.toHaveTextContent(
      'Enter a channel ID such as'
    );
  });

  it('hints at pasting an id when the list was cut short, and refreshes it', async () => {
    availableChannels([], true);
    setup();

    await openConnectChannel();
    expect(screen.getByTestId('streamsSlackAppChannelInputHelp')).toHaveTextContent(
      'Not seeing your channel?'
    );
    fireEvent.click(screen.getByTestId('streamsSlackAppRefreshAvailableChannels'));
    expect(refetchChannels).toHaveBeenCalled();
  });

  it('says the channel list could not load, so a failed refresh is not mistaken for no news', async () => {
    mockUseAvailableChannels.mockReturnValue({
      channels: [{ channel: 'C0ALERTS01', displayName: 'alerts' }],
      canAutojoin: false,
      isPreviousList: false,
      isLoading: false,
      isFetching: false,
      isError: true,
      isTruncated: false,
      refetch: refetchChannels,
    });
    setup();

    await openConnectChannel();
    expect(screen.getByTestId('streamsSlackAppChannelInputHelp')).toHaveTextContent(
      'Couldn’t load the channel list'
    );
    expect(screen.queryByTestId('streamsSlackAppAutojoinUnavailable')).not.toBeInTheDocument();
  });

  it('shows an Unbind button for a connected channel and opens a confirm modal', async () => {
    makeBindings([{ channel: 'C123', status: 'bound_to_self' }]);
    setup();

    const btn = await screen.findByTestId('streamsSlackAppUnbindChannelButton');
    expect(btn).toBeInTheDocument();

    fireEvent.click(btn);

    // Confirm modal should appear
    const modal = await screen.findByTestId('streamsSlackAppUnbindConfirmModal');
    expect(modal).toBeInTheDocument();

    // Confirming calls unbind — scope to the modal to avoid matching the list button
    const confirmBtn = within(modal).getByRole('button', { name: /^disconnect channel$/i });
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(unbindChannel).toHaveBeenCalledWith('C123'));
  });

  it('names the automations that stop triggering when a channel is disconnected', async () => {
    const slackAutomation = (name: string, channels: string[]) => ({
      name,
      isEnabled: true,
      trigger: { rows: [{ kind: 'slack', event: 'message', channels }] },
    });
    mockUseFetchAutomations.mockReturnValue({
      data: {
        automations: [
          slackAutomation('Triage on-call', ['C123']),
          slackAutomation('Other channel', ['C999']),
        ],
      },
    });
    makeBindings([{ channel: 'C123', status: 'bound_to_self' }]);
    setup();

    fireEvent.click(await screen.findByTestId('streamsSlackAppUnbindChannelButton'));

    const warning = await screen.findByTestId('streamsSlackAppAffectedAutomations');
    expect(warning).toHaveTextContent('1 automation will stop triggering from Slack');
    expect(warning).toHaveTextContent('Triage on-call');
    expect(warning).not.toHaveTextContent('Other channel');
  });

  it('explains a workspace disconnect with no connected channels, without an automations warning', async () => {
    mockUseFetchAutomations.mockReturnValue({
      data: {
        automations: [
          {
            name: 'Test Slack triggers',
            isEnabled: true,
            trigger: { rows: [{ kind: 'slack', event: 'message', channels: ['C123'] }] },
          },
        ],
      },
    });
    mockUseRelayAppConnection.mockReturnValue({
      ...connected(),
      workspace: { tenantKey: 'T1', name: 'Acme' },
    });
    setup();

    await openWorkspaceDisconnect();

    const modal = await screen.findByTestId('streamsSlackAppDisconnectConfirmModal');
    expect(modal).toHaveTextContent('Disconnect Acme from this project?');
    expect(modal).toHaveTextContent(
      "No channels are connected to this project. Other Elastic projects that use Acme aren't affected."
    );
    expect(screen.queryByTestId('streamsSlackAppAffectedAutomations')).not.toBeInTheDocument();
  });

  it('shows a loading line in the workspace disconnect modal while the channels load', async () => {
    mockUseAllRelayAppBindings.mockReturnValue({
      bindings: [],
      isLoading: true,
      isError: false,
      isComplete: true,
    });
    setup();

    await openWorkspaceDisconnect();

    expect(
      await screen.findByTestId('streamsSlackAppAffectedAutomationsLoading')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('streamsSlackAppAffectedAutomations')).not.toBeInTheDocument();
  });

  it('keeps Connect channels and does not claim no channels when the channel list failed to load', async () => {
    mockUseAllRelayAppBindings.mockReturnValue({ bindings: [], isError: true, isComplete: true });
    setup();

    expect(await screen.findByTestId('streamsSlackAppBindingsError')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSlackAppOpenConnectChannelButton')).toBeEnabled();

    await openWorkspaceDisconnect();

    const modal = await screen.findByTestId('streamsSlackAppDisconnectConfirmModal');
    expect(modal).not.toHaveTextContent('No channels are connected');
  });

  it('opens a confirm modal from the section header and disconnects the workspace on confirm', async () => {
    makeBindings([{ channel: 'C123', status: 'bound_to_self' }]);
    mockUseAllRelayAppBindings.mockReturnValue({
      bindings: [{ channel: 'C123', status: 'bound_to_self' }],
      isError: false,
      isComplete: true,
    });
    setup();

    await openWorkspaceDisconnect();

    const modal = await screen.findByTestId('streamsSlackAppDisconnectConfirmModal');
    expect(modal).toHaveTextContent('@Elastic stops answering in the connected channels');

    const confirmBtn = within(modal).getByRole('button', { name: /disconnect workspace/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(mockDisconnectWorkspace).toHaveBeenCalledTimes(1));
  });

  it('cancel on the workspace disconnect confirm modal does not disconnect', async () => {
    makeBindings([{ channel: 'C123', status: 'bound_to_self' }]);
    setup();

    await openWorkspaceDisconnect();

    const modal = await screen.findByTestId('streamsSlackAppDisconnectConfirmModal');
    const cancelBtn = within(modal).getByRole('button', { name: /cancel/i });
    fireEvent.click(cancelBtn);

    expect(mockDisconnectWorkspace).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByTestId('streamsSlackAppDisconnectConfirmModal')).not.toBeInTheDocument()
    );
  });

  it('cancel on the unbind confirm modal does not call unbind', async () => {
    makeBindings([{ channel: 'C123', status: 'bound_to_self' }]);
    setup();

    const btn = await screen.findByTestId('streamsSlackAppUnbindChannelButton');
    fireEvent.click(btn);

    const modal = await screen.findByTestId('streamsSlackAppUnbindConfirmModal');
    expect(modal).toBeInTheDocument();

    const cancelBtn = within(modal).getByRole('button', { name: /cancel/i });
    fireEvent.click(cancelBtn);

    expect(unbindChannel).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByTestId('streamsSlackAppUnbindConfirmModal')).not.toBeInTheDocument()
    );
  });

  it('shows a private channel as an accessible lock icon with its id and no name', async () => {
    makeBindings([{ channel: 'G0123456789', visibility: 'private', status: 'bound_to_self' }]);
    setup();

    expect(await screen.findByTestId('slackPrivateChannelIcon')).toBeInTheDocument();
    expect(screen.getByText('G0123456789')).toBeInTheDocument();
  });

  it('disables the connect, disconnect channel and workspace menu controls when canEdit is false', async () => {
    makeBindings([{ channel: 'C123', status: 'bound_to_self' }]);
    setup(false /* canEdit = false */);

    expect(await screen.findByTestId('streamsSlackAppOpenConnectChannelButton')).toBeDisabled();
    expect(screen.getByTestId('streamsSlackAppUnbindChannelButton')).toBeDisabled();
    expect(screen.getByTestId('streamsSlackAppWorkspaceMenuButton')).toBeDisabled();
  });

  it('renders one row per connected channel', async () => {
    makeBindings([
      { channel: 'C001', status: 'bound_to_self' },
      { channel: 'C002', status: 'bound_to_self' },
    ]);
    setup();

    expect(await screen.findByText('C001')).toBeInTheDocument();
    expect(screen.getByText('C002')).toBeInTheDocument();
  });

  it('shows Connect channels only in the empty state when no channels are connected', async () => {
    setup();

    expect(await screen.findByTestId('streamsSlackAppNoChannels')).toBeInTheDocument();
    expect(screen.getAllByTestId('streamsSlackAppOpenConnectChannelButton')).toHaveLength(1);
  });

  it('pages 8 channels at a time and searches past 5, showing how many match', async () => {
    makeBindings(
      Array.from({ length: 12 }, (_, index) => ({
        channel: `C${String(index + 1).padStart(3, '0')}`,
        displayName: `chan-${String(index + 1).padStart(2, '0')}`,
        status: 'bound_to_self' as const,
      }))
    );
    setup();

    expect(await screen.findAllByTestId('streamsSlackAppUnbindChannelButton')).toHaveLength(8);

    fireEvent.click(screen.getByTestId('pagination-button-next'));
    expect(screen.getAllByTestId('streamsSlackAppUnbindChannelButton')).toHaveLength(4);
    expect(screen.getByText('#chan-09')).toBeInTheDocument();

    const search = screen.getByTestId('streamsSlackAppChannelsSearch');
    fireEvent.change(search, { target: { value: '#chan-1' } });

    expect(screen.getAllByTestId('streamsSlackAppUnbindChannelButton')).toHaveLength(3);
    expect(screen.getByText('3 of 12')).toBeInTheDocument();

    // Selecting a filtered row keeps the active search visible next to the bulk bar.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 1' }));
    expect(screen.getByTestId('streamsSlackAppChannelsBulkBar')).toHaveTextContent('1 selected');
    expect(screen.getByTestId('streamsSlackAppChannelsSearch')).toHaveValue('#chan-1');
  });

  it('hides search with 5 or fewer channels', async () => {
    makeBindings([{ channel: 'C001', status: 'bound_to_self' }]);
    setup();

    await screen.findByText('C001');
    expect(screen.queryByTestId('streamsSlackAppChannelsSearch')).not.toBeInTheDocument();
  });

  it('disconnects the selected channels from the bulk bar and keeps failures selected', async () => {
    unbindChannels.mockResolvedValueOnce(['C002']);
    makeBindings([
      { channel: 'C001', displayName: 'alerts', status: 'bound_to_self' },
      { channel: 'C002', displayName: 'oncall', status: 'bound_to_self' },
      { channel: 'G003', visibility: 'private', status: 'bound_to_self' },
    ]);
    setup();

    const alerts = await screen.findByRole('checkbox', { name: 'Select row 1' });
    // Click telemetry collects the attributes of the clicked element and all its ancestors.
    for (const checkbox of screen.getAllByRole('checkbox')) {
      const attributes: string[] = [];
      for (let node: Element | null = checkbox; node; node = node.parentElement) {
        for (const { name, value } of Array.from(node.attributes))
          attributes.push(`${name}=${value}`);
      }
      expect(attributes.join('\n')).not.toMatch(/C001|C002|G003|alerts|oncall/);
    }
    fireEvent.click(alerts);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select row 2' }));
    expect(screen.getByTestId('streamsSlackAppChannelsBulkBar')).toHaveTextContent('2 selected');

    fireEvent.click(screen.getByTestId('streamsSlackAppBulkDisconnectButton'));
    const list = await screen.findByTestId('streamsSlackAppBulkDisconnectList');
    expect(list).toHaveTextContent('#alerts');
    expect(list).toHaveTextContent('#oncall');
    expect(list).not.toHaveTextContent('G003');

    const modal = screen.getByTestId('streamsSlackAppBulkDisconnectModal');
    fireEvent.click(within(modal).getByRole('button', { name: /^disconnect channels$/i }));
    await waitFor(() => expect(unbindChannels).toHaveBeenCalledWith(['C001', 'C002']));
    await waitFor(() =>
      expect(screen.queryByTestId('streamsSlackAppBulkDisconnectModal')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('streamsSlackAppChannelsBulkBar')).toHaveTextContent('1 selected');
    expect(screen.getByRole('checkbox', { name: 'Select row 2' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select row 1' })).not.toBeChecked();
  });

  it('keeps an open disconnect confirmation on its channel when an earlier channel appears', async () => {
    makeBindings([{ channel: 'C002', displayName: 'oncall', status: 'bound_to_self' }]);
    const { rerenderSection } = setup();

    fireEvent.click(await screen.findByTestId('streamsSlackAppUnbindChannelButton'));
    expect(await screen.findByTestId('streamsSlackAppUnbindConfirmModal')).toHaveTextContent(
      '#oncall'
    );

    makeBindings([
      { channel: 'C001', displayName: 'alerts', status: 'bound_to_self' },
      { channel: 'C002', displayName: 'oncall', status: 'bound_to_self' },
    ]);
    rerenderSection();

    const modal = screen.getByTestId('streamsSlackAppUnbindConfirmModal');
    expect(modal).toHaveTextContent('#oncall');
    expect(modal).not.toHaveTextContent('#alerts');
  });

  it('keeps Connect channels closed when Slack reconnects after a disconnect', async () => {
    const { rerenderSection } = setup();
    await openConnectChannel();
    expect(screen.getByTestId('streamsSlackAppConnectChannelModal')).toBeInTheDocument();

    mockUseRelayAppConnection.mockReturnValue({ ...connected(), status: 'not_connected' });
    rerenderSection();
    expect(screen.queryByTestId('streamsSlackAppConnectChannelModal')).not.toBeInTheDocument();

    mockUseRelayAppConnection.mockReturnValue(connected());
    rerenderSection();
    expect(screen.queryByTestId('streamsSlackAppConnectChannelModal')).not.toBeInTheDocument();
  });

  it('shows the channel rules only for a connected workspace', () => {
    mockUseChannelRules.mockReturnValue(noRules);
    const { rerenderSection } = setup();
    expect(screen.getByTestId('nightshiftSlackChannelRulesSection')).toBeInTheDocument();

    mockUseRelayAppConnection.mockReturnValue({ ...connected(), status: 'not_connected' });
    rerenderSection();
    expect(screen.queryByTestId('nightshiftSlackChannelRulesSection')).not.toBeInTheDocument();
  });
});
