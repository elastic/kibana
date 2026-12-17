/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import {
  RELAY_APP_CONNECTION_STATUS,
  type SlackAppCancelReconnectResponse,
  type SlackAppConfirmResponse,
  type SlackAppConnectResponse,
  type RelayAppConnectionStatus,
  type SlackAppDisconnectResponse,
  type SlackAppStatusResponse,
  type SlackAppWorkspace,
} from '@kbn/elastic-apps-common';
import { useKibana } from '../../../../hooks/use_kibana';
import { getFormattedError } from '../../../../common/errors';
import { RELAY_APP_BINDINGS_QUERY_KEY } from '../../../../data/relay_apps/use_relay_app_bindings';

const STATUS_ROUTE = '/internal/elastic_apps/slack/status';
const CONNECT_ROUTE = '/internal/elastic_apps/slack/connect';
const CONFIRM_ROUTE = '/internal/elastic_apps/slack/confirm';
const DISCONNECT_ROUTE = '/internal/elastic_apps/slack/disconnect';
const CANCEL_RECONNECT_ROUTE = '/internal/elastic_apps/slack/reconnect/cancel';
const POLL_INTERVAL_MS = 3_000;
const POLL_TIMEOUT_MS = 2 * 60 * 1_000;

export const RELAY_APP_CONNECTION_STATUS_QUERY_KEY = ['relayAppConnectionStatus'] as const;

export interface UseRelayAppConnection {
  isLoading: boolean;
  hasStatusRequestError: boolean;
  available: boolean;
  status: RelayAppConnectionStatus;
  pollTimedOut: boolean;
  isCheckingStatus: boolean;
  error?: string;
  workspace?: SlackAppWorkspace;
  createdBy?: string;
  createdAt?: string;
  /** A reconnect in progress; the current connection keeps working until it is confirmed. */
  reconnect?: SlackAppStatusResponse['reconnect'];
  isMutating: boolean;
  retryStatusRequest: () => void;
  connect: () => Promise<void>;
  /** Accepts the workspace awaiting confirmation; rejecting it is `disconnect`, or `cancelReconnect` for a reconnect. */
  confirm: (tenantKey: string) => Promise<void>;
  /** Drops the reconnect in progress and keeps the current connection. */
  cancelReconnect: (tenantKey?: string) => Promise<void>;
  /** With `tenantKey`, the server refuses if a different workspace is stored. */
  disconnect: (tenantKey?: string) => Promise<void>;
}

export function useRelayAppConnection(): UseRelayAppConnection {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  // Deadline until which we keep polling status while an install is in progress.
  // Reset to 0 (no polling) on disconnect, and pushed forward on connect.
  const pollDeadlineRef = useRef(0);
  const [pollTimedOut, setPollTimedOut] = useState(false);

  const statusQuery = useQuery<SlackAppStatusResponse, Error>({
    queryKey: RELAY_APP_CONNECTION_STATUS_QUERY_KEY,
    queryFn: ({ signal }) => http.get<SlackAppStatusResponse>(STATUS_ROUTE, { signal }),
    // Status is best-effort; surface nothing on transient errors.
    retry: false,
    refetchInterval: (data) => {
      const stillInProgress =
        data?.status === RELAY_APP_CONNECTION_STATUS.oauthInProgress ||
        data?.reconnect?.status === RELAY_APP_CONNECTION_STATUS.oauthInProgress;
      if (stillInProgress && !pollDeadlineRef.current) {
        pollDeadlineRef.current = Date.now() + POLL_TIMEOUT_MS;
      }
      if (!stillInProgress) {
        pollDeadlineRef.current = 0;
      }
      return stillInProgress && Date.now() < pollDeadlineRef.current ? POLL_INTERVAL_MS : false;
    },
  });

  const isInstallInProgress =
    statusQuery.data?.status === RELAY_APP_CONNECTION_STATUS.oauthInProgress;

  useEffect(() => {
    setPollTimedOut(false);
    if (!isInstallInProgress) {
      return;
    }
    if (!pollDeadlineRef.current) {
      pollDeadlineRef.current = Date.now() + POLL_TIMEOUT_MS;
    }
    const timer = setTimeout(
      () => setPollTimedOut(true),
      Math.max(pollDeadlineRef.current - Date.now(), 0)
    );
    return () => clearTimeout(timer);
  }, [isInstallInProgress]);

  const connectMutation = useMutation<SlackAppConnectResponse, Error>({
    mutationFn: () => http.post<SlackAppConnectResponse>(CONNECT_ROUTE),
    onSuccess: () => {
      pollDeadlineRef.current = Date.now() + POLL_TIMEOUT_MS;
    },
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.settings.apps.connectError', {
          defaultMessage: 'Failed to start the Slack connection',
        }),
      });
    },
    onSettled: () => {
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: RELAY_APP_CONNECTION_STATUS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: RELAY_APP_BINDINGS_QUERY_KEY }),
      ]);
    },
  });

  const cancelReconnectMutation = useMutation<
    SlackAppCancelReconnectResponse,
    Error,
    string | undefined
  >({
    mutationFn: (tenantKey) => {
      pollDeadlineRef.current = 0;
      return tenantKey
        ? http.post<SlackAppCancelReconnectResponse>(CANCEL_RECONNECT_ROUTE, {
            body: JSON.stringify({ tenantKey }),
          })
        : http.post<SlackAppCancelReconnectResponse>(CANCEL_RECONNECT_ROUTE);
    },
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.settings.apps.cancelReconnectError', {
          defaultMessage: 'Failed to cancel the Slack reconnect',
        }),
      });
    },
    onSettled: () => {
      return queryClient.invalidateQueries({ queryKey: RELAY_APP_CONNECTION_STATUS_QUERY_KEY });
    },
  });

  const confirmMutation = useMutation<SlackAppConfirmResponse, Error, string>({
    mutationFn: (tenantKey) =>
      http.post<SlackAppConfirmResponse>(CONFIRM_ROUTE, { body: JSON.stringify({ tenantKey }) }),
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.settings.apps.confirmError', {
          defaultMessage: 'Failed to confirm the Slack workspace',
        }),
      });
    },
    onSettled: () => {
      return queryClient.invalidateQueries({ queryKey: RELAY_APP_CONNECTION_STATUS_QUERY_KEY });
    },
  });

  const disconnectMutation = useMutation<SlackAppDisconnectResponse, Error, string | undefined>({
    mutationFn: (tenantKey) => {
      pollDeadlineRef.current = 0;
      return tenantKey
        ? http.post<SlackAppDisconnectResponse>(DISCONNECT_ROUTE, {
            body: JSON.stringify({ tenantKey }),
          })
        : http.post<SlackAppDisconnectResponse>(DISCONNECT_ROUTE);
    },
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.settings.apps.disconnectError', {
          defaultMessage: 'Failed to disconnect the Slack app',
        }),
      });
    },
    onSettled: () => {
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: RELAY_APP_CONNECTION_STATUS_QUERY_KEY }),
        // Disconnecting drops all channel bindings, so the cached list must refetch.
        queryClient.invalidateQueries({ queryKey: RELAY_APP_BINDINGS_QUERY_KEY }),
      ]);
    },
  });

  return {
    isLoading: statusQuery.isLoading,
    hasStatusRequestError: statusQuery.data == null && statusQuery.isError,
    available: statusQuery.data?.available ?? false,
    status: statusQuery.data?.status ?? RELAY_APP_CONNECTION_STATUS.notConnected,
    pollTimedOut,
    isCheckingStatus: statusQuery.isFetching,
    error: statusQuery.data?.error,
    workspace: statusQuery.data?.workspace,
    createdBy: statusQuery.data?.createdBy,
    createdAt: statusQuery.data?.createdAt,
    reconnect: statusQuery.data?.reconnect,
    isMutating:
      connectMutation.isLoading ||
      confirmMutation.isLoading ||
      cancelReconnectMutation.isLoading ||
      disconnectMutation.isLoading,
    retryStatusRequest: () => {
      void statusQuery.refetch();
    },
    connect: async () => {
      // Open the tab synchronously, inside the click gesture: `mutateAsync`
      // below awaits a network round-trip, and by the time it resolves the
      // click's user-activation has expired, so opening the tab from
      // `onSuccess` gets treated as an unsolicited popup and blocked by most
      // browsers. Navigate this pre-opened tab once we have the URL instead.
      const authWindow = window.open('', '_blank');
      if (authWindow) {
        // Detach the opener reference to protect against reverse tabnabbing,
        // while keeping our own handle so we can navigate the tab below.
        authWindow.opener = null;
      }

      try {
        const response = await connectMutation.mutateAsync();
        if (authWindow && !authWindow.closed) {
          authWindow.location.replace(response.authorizeUrl);
        }
      } catch (error) {
        authWindow?.close();
        throw error;
      }
    },
    confirm: async (tenantKey) => {
      await confirmMutation.mutateAsync(tenantKey);
    },
    cancelReconnect: async (tenantKey) => {
      await cancelReconnectMutation.mutateAsync(tenantKey);
    },
    disconnect: async (tenantKey) => {
      await disconnectMutation.mutateAsync(tenantKey);
    },
  };
}
