/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type {
  SlackAppAvailableChannelsResponse,
  SlackAppBindChannelResponse,
  SlackAppBindingsResponse,
  SlackAppUnbindChannelResponse,
  SlackAvailableChannel,
  SlackChannelBinding,
} from '@kbn/significant-events-plugin/common';
import { buildPath, type HttpStart } from '@kbn/core-http-browser';
import { useKibana } from '../../hooks/use_kibana';
import { getFormattedError } from '../../common/errors';

const BINDINGS_ROUTE = '/internal/significant_events/apps/slack/bindings';
const AVAILABLE_CHANNELS_ROUTE = '/internal/significant_events/apps/slack/available_channels';
const BIND_CHANNEL_ROUTE = `/internal/significant_events/apps/slack/bindings/{channelId}/bind`;
const UNBIND_CHANNEL_ROUTE = `/internal/significant_events/apps/slack/bindings/{channelId}/unbind`;

export const RELAY_APP_BINDINGS_QUERY_KEY = ['relayAppConnectionBindings'] as const;
export const RELAY_APP_AVAILABLE_CHANNELS_QUERY_KEY = ['relayAppAvailableChannels'] as const;

/** Stable reference for the loading/empty state so the table `items` prop stays referentially equal. */
const EMPTY_BINDINGS: SlackChannelBinding[] = [];

// Connected channels only change via bind/unbind in this UI (which invalidate these
// queries), so cached results stay fresh and revisiting one avoids a redundant fetch.
const BINDINGS_QUERY_OPTIONS = { retry: false, staleTime: 30_000 } as const;

const fetchBindingsPage = (
  http: HttpStart,
  { perPage, cursor, signal }: { perPage: number; cursor?: string; signal?: AbortSignal }
): Promise<SlackAppBindingsResponse> =>
  http.get<SlackAppBindingsResponse>(BINDINGS_ROUTE, {
    query: { perPage, ...(cursor ? { cursor } : {}) },
    signal,
  });

/** Largest page the bindings route accepts. */
const ALL_BINDINGS_PAGE_SIZE = 200;
// Bounds the walk if the Relay keeps returning a cursor.
const ALL_BINDINGS_MAX_PAGES = 10;

export interface UseAllRelayAppBindings {
  bindings: SlackChannelBinding[];
  isLoading: boolean;
  isError: boolean;
  /** False when the page bound was hit before the Relay ran out of pages. */
  isComplete: boolean;
}

/** Every Slack channel connected to this deployment, for pickers and the settings table. */
export function useAllRelayAppBindings({
  enabled = true,
}: { enabled?: boolean } = {}): UseAllRelayAppBindings {
  const {
    services: { http },
  } = useKibana();

  const query = useQuery({
    queryKey: [...RELAY_APP_BINDINGS_QUERY_KEY, 'all'],
    queryFn: async ({ signal }) => {
      const bindings: SlackChannelBinding[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < ALL_BINDINGS_MAX_PAGES; page++) {
        const response = await fetchBindingsPage(http, {
          perPage: ALL_BINDINGS_PAGE_SIZE,
          cursor,
          signal,
        });
        bindings.push(...response.bindings.filter(({ channel }) => channel != null));
        cursor = response.nextCursor;
        if (!cursor) break;
      }
      bindings.sort((left, right) =>
        formatChannelLabel(left).localeCompare(formatChannelLabel(right))
      );
      return { bindings, isComplete: !cursor };
    },
    ...BINDINGS_QUERY_OPTIONS,
    enabled,
  });

  return {
    bindings: query.data?.bindings ?? EMPTY_BINDINGS,
    isLoading: query.isLoading && enabled,
    isError: query.isError,
    isComplete: query.data?.isComplete ?? true,
  };
}

const EMPTY_AVAILABLE_CHANNELS: SlackAvailableChannel[] = [];

export interface UseAvailableChannels {
  channels: SlackAvailableChannel[];
  isLoading: boolean;
  isError: boolean;
  /** True when the Relay stopped listing early, so a channel may be missing from `channels`. */
  isTruncated: boolean;
}

/**
 * Public channels @Elastic is in that no deployment has connected yet. A failure is not toasted:
 * the picker falls back to entering a channel ID or link, which always works.
 */
export function useAvailableChannels(): UseAvailableChannels {
  const {
    services: { http },
  } = useKibana();

  // Not cached: the Relay lists from Slack on each call, and a channel was likely just invited.
  const query = useQuery<SlackAppAvailableChannelsResponse, Error>({
    queryKey: RELAY_APP_AVAILABLE_CHANNELS_QUERY_KEY,
    queryFn: ({ signal }) =>
      http.get<SlackAppAvailableChannelsResponse>(AVAILABLE_CHANNELS_ROUTE, { signal }),
    retry: false,
    cacheTime: 0,
    refetchOnWindowFocus: false,
  });

  return {
    channels: query.data?.channels ?? EMPTY_AVAILABLE_CHANNELS,
    isLoading: query.isLoading,
    isError: query.isError,
    isTruncated: query.data?.truncated ?? false,
  };
}

/** Plain-text label; the Relay withholds a private channel's name. */
export const formatChannelLabel = ({
  displayName,
  visibility,
  channel,
}: SlackChannelBinding): string => {
  if (displayName != null) return `#${displayName}`;
  if (visibility === 'private') {
    return i18n.translate('xpack.nightshift.settings.apps.privateChannelLabel', {
      defaultMessage: 'Private · {channelId}',
      values: { channelId: channel ?? '' },
    });
  }
  return channel ?? '';
};

/** Label for a stored channel value; a value that is not a connected channel id is kept as is. */
export const formatChannelValue = (value: string, bindings: SlackChannelBinding[]): string => {
  const binding = bindings.find(({ channel }) => channel === value);
  return binding ? formatChannelLabel(binding) : value;
};

export type BindFailureReason =
  | 'not_a_member'
  | 'private_channel_access_required'
  | 'channel_taken'
  | 'other';

export interface BindFailure {
  reason: BindFailureReason;
  message: string;
}

const KNOWN_BIND_REASONS: readonly string[] = [
  'not_a_member',
  'private_channel_access_required',
  'channel_taken',
];

export const toBindFailure = (error: unknown): BindFailure => {
  const { body } = error as {
    body?: { message?: unknown; attributes?: { data?: { reason?: unknown } } };
  };
  const reason = body?.attributes?.data?.reason;
  return {
    reason:
      typeof reason === 'string' && KNOWN_BIND_REASONS.includes(reason)
        ? (reason as BindFailureReason)
        : 'other',
    message: getFormattedError(error).message,
  };
};

export interface UseBindChannel {
  bind: (channelId: string) => Promise<void>;
  isLoading: boolean;
  failure?: BindFailure;
  clearFailure: () => void;
}

/** Mutation hook for binding a channel to this deployment. */
export function useBindChannel(): UseBindChannel {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  const mutation = useMutation<SlackAppBindChannelResponse, Error, string>({
    mutationFn: (channelId: string) =>
      http.post<SlackAppBindChannelResponse>(buildPath(BIND_CHANNEL_ROUTE, { channelId })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: RELAY_APP_BINDINGS_QUERY_KEY }),
  });

  return {
    bind: async (channelId: string) => {
      await mutation.mutateAsync(channelId);
      // The name comes from the bindings cache; the id is shown when that page isn't cached.
      const connected = queryClient
        .getQueriesData<{ bindings: SlackChannelBinding[] }>(RELAY_APP_BINDINGS_QUERY_KEY)
        .flatMap(([, data]) => data?.bindings ?? [])
        .find(({ channel }) => channel === channelId);
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.nightshift.settings.apps.bindChannelSuccessTitle', {
          defaultMessage: '{channel} connected',
          values: { channel: connected ? formatChannelLabel(connected) : channelId },
        }),
        text: i18n.translate('xpack.nightshift.settings.apps.bindChannelSuccessText', {
          defaultMessage:
            '@Elastic posted a confirmation in the channel and will answer mentions there.',
        }),
      });
    },
    isLoading: mutation.isLoading,
    failure: mutation.error ? toBindFailure(mutation.error) : undefined,
    clearFailure: mutation.reset,
  };
}

export interface UseUnbindChannel {
  unbind: (channelId: string) => Promise<void>;
  isLoading: boolean;
}

/** Per-row mutation hook for releasing a channel binding from this deployment. */
export function useUnbindChannel(): UseUnbindChannel {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  const mutation = useMutation<SlackAppUnbindChannelResponse, Error, string>({
    mutationFn: (channelId: string) =>
      http.post<SlackAppUnbindChannelResponse>(buildPath(UNBIND_CHANNEL_ROUTE, { channelId })),
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.settings.apps.unbindChannelError', {
          defaultMessage: 'Failed to unbind the Slack channel',
        }),
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: RELAY_APP_BINDINGS_QUERY_KEY }),
  });

  return {
    unbind: (channelId: string) => mutation.mutateAsync(channelId).then(() => undefined),
    isLoading: mutation.isLoading,
  };
}

export interface UseUnbindChannels {
  /** Resolves with the ids that failed to disconnect. */
  unbindAll: (channelIds: string[]) => Promise<string[]>;
  isLoading: boolean;
}

/** Releases several channel bindings one at a time, with a single toast for any failures. */
export function useUnbindChannels(): UseUnbindChannels {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  const mutation = useMutation<string[], Error, string[]>({
    mutationFn: async (channelIds) => {
      const failed: string[] = [];
      let firstError: unknown;
      for (const channelId of channelIds) {
        try {
          await http.post<SlackAppUnbindChannelResponse>(
            buildPath(UNBIND_CHANNEL_ROUTE, { channelId })
          );
        } catch (error) {
          failed.push(channelId);
          firstError ??= error;
        }
      }
      if (failed.length > 0) {
        notifications.toasts.addError(getFormattedError(firstError), {
          title: i18n.translate('xpack.nightshift.settings.apps.unbindChannelsError', {
            defaultMessage:
              'Failed to disconnect {failed} of {total} Slack {total, plural, one {channel} other {channels}}',
            values: { failed: failed.length, total: channelIds.length },
          }),
        });
      }
      return failed;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: RELAY_APP_BINDINGS_QUERY_KEY }),
  });

  return { unbindAll: mutation.mutateAsync, isLoading: mutation.isLoading };
}
