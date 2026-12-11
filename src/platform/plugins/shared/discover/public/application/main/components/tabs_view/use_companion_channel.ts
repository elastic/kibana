/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect } from 'react';
import {
  DISCOVER_COMPANION_CHANNEL_NAME,
  DISCOVER_COMPANION_WINDOW_NAME,
  type DiscoverCompanionAck,
  type DiscoverCompanionMessage,
  type DiscoverCompanionRequest,
} from '../../../../../common/companion_channel';
import {
  internalStateActions,
  selectTab,
  useInternalStateDispatch,
  useInternalStateGetState,
} from '../../state_management/redux';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';

/**
 * POC: lets other Kibana apps drive this Discover instance over a `BroadcastChannel`, but only
 * when it runs in the companion browser tab (see `common/companion_channel.ts`).
 */
export const useCompanionChannel = () => {
  const dispatch = useInternalStateDispatch();
  const getState = useInternalStateGetState();
  const { toastNotifications } = useDiscoverServices();

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return;
    }

    const channel = new BroadcastChannel(DISCOVER_COMPANION_CHANNEL_NAME);

    const getCurrentTab = () => {
      const state = getState();
      return selectTab(state, state.tabs.unsafeCurrentId);
    };

    const handleRequest = async (request: DiscoverCompanionRequest) => {
      switch (request.type) {
        case 'openTab': {
          await dispatch(
            internalStateActions.openInNewTab({
              tabLabel: request.label,
              appState: { query: { esql: request.esql } },
              globalState: request.timeRange ? { timeRange: request.timeRange } : undefined,
            })
          );
          return getCurrentTab().label;
        }
        case 'addFilter': {
          const currentTab = getCurrentTab();
          dispatch(
            internalStateActions.addFilter({
              tabId: currentTab.id,
              field: request.field,
              value: request.value,
              mode: request.negate ? '-' : '+',
            })
          );
          return currentTab.label;
        }
      }
    };

    channel.onmessage = async ({ data }: MessageEvent<DiscoverCompanionMessage>) => {
      // Read the name on every message: the user can't rename a tab, but a companion tab can be
      // reused by navigating it, and only the named tab may act on requests.
      if (window.name !== DISCOVER_COMPANION_WINDOW_NAME || data.type === 'ack') {
        return;
      }

      let ack: DiscoverCompanionAck;
      try {
        const tabLabel = await handleRequest(data);
        ack = {
          type: 'ack',
          requestId: data.requestId,
          ok: true,
          handledInMs: Date.now() - data.sentAt,
          tabLabel,
        };
        toastNotifications.addInfo({
          title: data.type === 'openTab' ? `Opened "${tabLabel}"` : `Added ${data.field} to "${tabLabel}"`,
        });
      } catch (error) {
        ack = {
          type: 'ack',
          requestId: data.requestId,
          ok: false,
          handledInMs: Date.now() - data.sentAt,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      channel.postMessage(ack);
    };

    return () => channel.close();
  }, [dispatch, getState, toastNotifications]);
};
