/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { NotificationsStart } from '@kbn/core/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import {
  DISCOVER_APP_LOCATOR,
  DISCOVER_COMPANION_CHANNEL_NAME,
  DISCOVER_COMPANION_WINDOW_NAME,
  type DiscoverAppLocatorParams,
  type DiscoverCompanionAck,
  type DiscoverCompanionMessage,
  type DiscoverCompanionRequest,
} from '@kbn/discover-plugin/common';

/** How long we wait for a live companion Discover tab to apply a request before reloading it */
const ACK_TIMEOUT_MS = 1500;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type CompanionRequestPayload = DistributiveOmit<
  DiscoverCompanionRequest,
  'requestId' | 'sentAt'
>;

export type CompanionResult =
  | { mode: 'inPlace'; ms: number; tabLabel?: string }
  | { mode: 'reload' }
  | { mode: 'blocked' };

interface SendToDiscoverCompanionParams {
  request: CompanionRequestPayload;
  /**
   * Discover locator params used when there is no live companion Discover tab to talk to: the
   * named browser tab gets (re)loaded with them instead.
   */
  getFallbackLocatorParams: () => Promise<DiscoverAppLocatorParams>;
  share: SharePluginStart;
  notifications: NotificationsStart;
}

const waitForAck = (requestId: string): Promise<DiscoverCompanionAck | undefined> =>
  new Promise((resolve) => {
    const channel = new BroadcastChannel(DISCOVER_COMPANION_CHANNEL_NAME);
    const done = (ack?: DiscoverCompanionAck) => {
      clearTimeout(timeout);
      channel.close();
      resolve(ack);
    };
    const timeout = setTimeout(() => done(undefined), ACK_TIMEOUT_MS);
    channel.onmessage = ({ data }: MessageEvent<DiscoverCompanionMessage>) => {
      if (data.type === 'ack' && data.requestId === requestId) {
        done(data);
      }
    };
  });

const isBlankWindow = (target: Window) => {
  try {
    return target.location.href === 'about:blank';
  } catch (e) {
    // Not same-origin (shouldn't happen for a Kibana tab): treat as unusable and reload it
    return true;
  }
};

/**
 * POC: sends an investigation to the single, reused "companion" Discover browser tab.
 *
 * MUST be called synchronously from the click handler: `window.open` only escapes the popup
 * blocker while handling a user gesture, so it runs before anything async.
 *
 * - `window.open('', name)` focuses the companion tab if this browser context already knows it, or
 *   opens a blank one. An empty URL never navigates an existing tab.
 * - Blank tab: navigate it to Discover through the locator (full Kibana load).
 * - Existing tab: post the request on the `BroadcastChannel` and wait for Discover to ack it. If it
 *   doesn't (the tab navigated away from Discover, is still loading, ...), reload it via the locator.
 */
export const sendToDiscoverCompanion = async ({
  request,
  getFallbackLocatorParams,
  share,
  notifications,
}: SendToDiscoverCompanionParams): Promise<CompanionResult> => {
  const startedAt = performance.now();
  const companion = window.open('', DISCOVER_COMPANION_WINDOW_NAME);

  if (!companion) {
    notifications.toasts.addWarning({
      title: 'Discover could not be opened',
      text: 'Your browser blocked the Discover tab. Allow pop-ups for Kibana and try again.',
    });
    return { mode: 'blocked' };
  }

  const reload = async (): Promise<CompanionResult> => {
    const locator = share.url.locators.get<DiscoverAppLocatorParams>(DISCOVER_APP_LOCATOR);
    const url = await locator?.getUrl(await getFallbackLocatorParams(), { absolute: true });
    if (url) {
      companion.location.href = url;
    }
    // eslint-disable-next-line no-console
    console.info('[discover-companion] reload', { request: request.type });
    return { mode: 'reload' };
  };

  if (isBlankWindow(companion)) {
    return reload();
  }

  const requestId = uuidv4();
  const ackPromise = waitForAck(requestId);
  const channel = new BroadcastChannel(DISCOVER_COMPANION_CHANNEL_NAME);
  channel.postMessage({ ...request, requestId, sentAt: Date.now() } as DiscoverCompanionRequest);
  channel.close();

  const ack = await ackPromise;
  if (!ack?.ok) {
    return reload();
  }

  const ms = Math.round(performance.now() - startedAt);
  // eslint-disable-next-line no-console
  console.info('[discover-companion] in place', { request: request.type, ms, ack });
  return { mode: 'inPlace', ms, tabLabel: ack.tabLabel };
};
