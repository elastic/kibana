/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import {
  RELAY_DEV_IMAGE,
  RELAY_DEV_SLACK_STUB_URL,
  RELAY_DEV_URL,
  SLACK_STUB_CHANNEL_NAME,
  SLACK_STUB_TENANT_KEY,
} from './constants';
import type { JsonRequest } from './http_client';
import { poll } from './kibana_steps';

const SLACK_APP_PATH = '/internal/elastic_apps/slack';
const STUB_HOSTNAMES = ['localhost', '127.0.0.1'];

interface SlackAppStatus {
  available: boolean;
  status: string;
  error?: string;
  workspace?: { tenantKey: string; name?: string };
}

interface ChannelsResponse {
  channels: Array<{ channel: string; displayName: string }>;
}

interface BindingsResponse {
  bindings: Array<{ channel?: string; displayName?: string }>;
}

/** Whether `url` is on the Slack stub of the Relay dev container, the only Slack the setup approves. */
export const isSlackStubUrl = (url: string): boolean => {
  try {
    const { hostname, port } = new URL(url);
    return STUB_HOSTNAMES.includes(hostname) && port === new URL(RELAY_DEV_SLACK_STUB_URL).port;
  } catch {
    return false;
  }
};

/** The stub approves the install at once and redirects to the Relay's callback, which completes it. */
const approveInstall = async (authorizeUrl: string): Promise<void> => {
  const authorize = await fetch(authorizeUrl, { redirect: 'manual' });
  const callbackUrl = authorize.headers.get('location');
  if (!callbackUrl) {
    throw new Error(`The Slack stub did not redirect to the Relay (status ${authorize.status})`);
  }
  const callbackTarget = new URL(callbackUrl, authorizeUrl);
  if (callbackTarget.origin !== new URL(RELAY_DEV_URL).origin) {
    throw new Error(`The Slack stub redirected to ${callbackTarget.origin}, not to the Relay`);
  }
  // Not followed further: the Relay then redirects to Kibana, which the host may not resolve.
  const callback = await fetch(callbackTarget, { redirect: 'manual' });
  if (callback.status >= 400) {
    throw new Error(`The Relay's Slack callback answered ${callback.status}`);
  }
};

const waitForInstall = async (kibana: JsonRequest): Promise<SlackAppStatus> => {
  let last: SlackAppStatus | undefined;
  const reached = await poll(
    async () => {
      last = await kibana<SlackAppStatus>(`${SLACK_APP_PATH}/status`);
      return last.status === 'pending_confirmation' || last.status === 'connected'
        ? last
        : undefined;
    },
    { timeoutMs: 30_000, intervalMs: 1_000 }
  );
  if (!reached) {
    throw new Error(
      `The Slack install did not complete (status ${last?.status ?? 'unknown'}${
        last?.error ? `: ${last.error}` : ''
      })`
    );
  }
  return reached;
};

const bindChannel = async (kibana: JsonRequest, log: ToolingLog): Promise<void> => {
  const { bindings } = await kibana<BindingsResponse>(`${SLACK_APP_PATH}/bindings`);
  if (bindings.some(({ displayName }) => displayName === SLACK_STUB_CHANNEL_NAME)) {
    log.success(`#${SLACK_STUB_CHANNEL_NAME} is already bound`);
    return;
  }
  const { channels } = await kibana<ChannelsResponse>(`${SLACK_APP_PATH}/available_channels`);
  const channel = channels.find(({ displayName }) => displayName === SLACK_STUB_CHANNEL_NAME);
  if (!channel) {
    log.warning(
      `The Slack stub has no #${SLACK_STUB_CHANNEL_NAME} channel; run: docker pull ${RELAY_DEV_IMAGE}`
    );
    return;
  }
  await kibana(`${SLACK_APP_PATH}/bindings/${encodeURIComponent(channel.channel)}/bind`, {
    method: 'POST',
  });
  log.success(`Bound #${SLACK_STUB_CHANNEL_NAME} to this Kibana`);
};

/** Disconnects the Slack stub workspace, and no other, so the Relay revokes the service account. */
export const disconnectSlackStub = async (kibana: JsonRequest): Promise<boolean> => {
  const { workspace } = await kibana<SlackAppStatus>(`${SLACK_APP_PATH}/status`);
  if (workspace?.tenantKey !== SLACK_STUB_TENANT_KEY) return false;
  await kibana(`${SLACK_APP_PATH}/disconnect`, {
    method: 'POST',
    body: { tenantKey: SLACK_STUB_TENANT_KEY },
  });
  return true;
};

/**
 * Connects the Relay dev container's Slack stub workspace and binds its #general channel. With
 * `freshRelay`, the container's in-memory install is gone, so a stored connection is reset first.
 * Safe to re-run.
 */
export const connectSlackStub = async (
  kibana: JsonRequest,
  log: ToolingLog,
  { freshRelay }: { freshRelay: boolean }
): Promise<void> => {
  const initial = await kibana<SlackAppStatus>(`${SLACK_APP_PATH}/status`);
  if (!initial.available) {
    log.info('Slack is not available on this Kibana; skipping the Slack setup');
    return;
  }
  const isConnected =
    initial.status === 'connected' && !(freshRelay && (await disconnectSlackStub(kibana)));
  if (!isConnected) {
    const { authorizeUrl } = await kibana<{ authorizeUrl: string }>(`${SLACK_APP_PATH}/connect`, {
      method: 'POST',
    });
    if (!isSlackStubUrl(authorizeUrl)) {
      throw new Error(`The Relay's authorize URL is not on the Slack stub: ${authorizeUrl}`);
    }
    await approveInstall(authorizeUrl);
    const installed = await waitForInstall(kibana);
    if (installed.status === 'pending_confirmation' && installed.workspace) {
      await kibana(`${SLACK_APP_PATH}/confirm`, {
        method: 'POST',
        body: { tenantKey: installed.workspace.tenantKey },
      });
    }
    log.success('Connected the Slack stub workspace');
  } else {
    log.success('The Slack workspace is already connected');
  }
  await bindChannel(kibana, log);
};
