/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RELAY_APP_CONNECTION_STATUS } from '@kbn/elastic-apps-common';
import type { ConnectorTypeGroup } from '../../../data/sandbox_connectors/use_connectors_by_type';
import {
  toGithubConnectionState,
  toSlackConnectionState,
  type SlackConnectionInput,
} from './use_automation_connections';

const slackInput = (overrides: Partial<SlackConnectionInput>): SlackConnectionInput => ({
  isLoading: false,
  hasStatusRequestError: false,
  available: true,
  status: RELAY_APP_CONNECTION_STATUS.connected,
  workspaceName: 'Acme',
  channelCount: 4,
  channelsLoading: false,
  ...overrides,
});

describe('toSlackConnectionState', () => {
  it.each([
    ['status is loading', { isLoading: true }, 'loading'],
    ['channels are loading', { channelsLoading: true }, 'loading'],
    ['no Slack App is deployed', { available: false }, 'unavailable'],
    ['not connected', { status: RELAY_APP_CONNECTION_STATUS.notConnected }, 'disconnected'],
    ['install errored', { status: RELAY_APP_CONNECTION_STATUS.error }, 'disconnected'],
    [
      'awaiting authorization',
      { status: RELAY_APP_CONNECTION_STATUS.oauthInProgress },
      'disconnected',
    ],
    [
      'awaiting confirmation',
      { status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation },
      'disconnected',
    ],
    ['status request failed', { hasStatusRequestError: true }, 'disconnected'],
    ['connected without channels', { channelCount: 0 }, 'needsChannels'],
    ['connected with channels', { channelCount: 4 }, 'connected'],
    ['connected, channel list failed', { channelCount: undefined }, 'connected'],
  ] as const)('%s -> %s', (_label, overrides, expected) => {
    expect(toSlackConnectionState(slackInput(overrides)).status).toBe(expected);
  });

  it('describes the workspace and channel count', () => {
    expect(toSlackConnectionState(slackInput({})).detail).toBe('Acme, 4 channels');
    expect(toSlackConnectionState(slackInput({ channelCount: 1 })).detail).toBe('Acme, 1 channel');
  });

  it('gives awaiting confirmation its own detail', () => {
    const awaiting = toSlackConnectionState(
      slackInput({ status: RELAY_APP_CONNECTION_STATUS.pendingConfirmation })
    );
    const notConnected = toSlackConnectionState(
      slackInput({ status: RELAY_APP_CONNECTION_STATUS.notConnected })
    );
    expect(awaiting.detail).toContain('confirm');
    expect(notConnected.detail).toBeUndefined();
  });
});

const group = (id: string, connectorIds: string[]): ConnectorTypeGroup =>
  ({
    actionType: { id },
    connectors: connectorIds.map((connectorId) => ({
      id: connectorId,
      name: `Name ${connectorId}`,
    })),
    assignedCount: 0,
  }) as unknown as ConnectorTypeGroup;

describe('toGithubConnectionState', () => {
  it.each([
    ['loading', true, [], [], 'loading'],
    ['type not offered', false, [group('.http', ['a'])], ['a'], 'unavailable'],
    ['no connector', false, [group('.github', [])], [], 'disconnected'],
    ['connector not assigned', false, [group('.github', ['g1'])], ['x'], 'disconnected'],
    ['connector assigned', false, [group('.github', ['g1'])], ['g1'], 'connected'],
  ] as const)('%s', (_label, isLoading, groups, assignedIds, expected) => {
    expect(toGithubConnectionState({ isLoading, groups, assignedIds }).status).toBe(expected);
  });

  it('names the assigned connector', () => {
    const state = toGithubConnectionState({
      isLoading: false,
      groups: [group('.github', ['g1'])],
      assignedIds: ['g1'],
    });
    expect(state.detail).toBe('Name g1');
  });
});
