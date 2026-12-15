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
} from '@kbn/elastic-apps-common';
import { buildPath, type HttpStart } from '@kbn/core-http-browser';
import { useKibana } from '../../hooks/use_kibana';
import { getFormattedError } from '../../common/errors';

const BINDINGS_ROUTE = '/internal/elastic_apps/slack/bindings';
const AVAILABLE_CHANNELS_ROUTE = '/internal/elastic_apps/slack/available_channels';
const BIND_CHANNEL_ROUTE = `/internal/elastic_apps/slack/bindings/{channelId}/bind`;
const UNBIND_CHANNEL_ROUTE = `/internal/elastic_apps/slack/bindings/{channelId}/unbind`;

export const RELAY_APP_BINDINGS_QUERY_KEY = ['relayAppConnectionBindings'] as const;
export const RELAY_APP_AVAILABLE_CHANNELS_QUERY_KEY = ['relayAppAvailableChannels'] as const;
const ALL_BINDINGS_QUERY_KEY = [...RELAY_APP_BINDINGS_QUERY_KEY, 'all'] as const;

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
  return useAllRelayAppBindingsWithHttp(http, enabled);
}

export function useAllRelayAppBindingsWithHttp(
  http: HttpStart,
  enabled = true
): UseAllRelayAppBindings {
  const query = useQuery({
    queryKey: ALL_BINDINGS_QUERY_KEY,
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
  canAutojoin: boolean;
  /** True while `channels` is still the list from before `autojoin` changed. */
  isPreviousList: boolean;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  /** True when the Relay stopped listing early, so a channel may be missing from `channels`. */
  isTruncated: boolean;
  refetch: () => void;
}

/**
 * Public channels @Elastic is in that no deployment has connected yet. A failure is not toasted:
 * the picker falls back to entering a channel ID or link, which always works.
 */
export function useAvailableChannels({
  autojoin = false,
}: { autojoin?: boolean } = {}): UseAvailableChannels {
  const {
    services: { http },
  } = useKibana();
  return useAvailableChannelsWithHttp(http, true, autojoin);
}

export function useAvailableChannelsWithHttp(
  http: HttpStart,
  enabled = true,
  autojoin = false
): UseAvailableChannels {
  // Not cached: the Relay lists from Slack on each call, and a channel was likely just invited.
  // `autojoin` also lists joinable channels, so it is a separate list; the previous one stays
  // while it loads so `canAutojoin` does not flicker.
  const query = useQuery<SlackAppAvailableChannelsResponse, Error>({
    queryKey: autojoin
      ? [...RELAY_APP_AVAILABLE_CHANNELS_QUERY_KEY, 'autojoin']
      : RELAY_APP_AVAILABLE_CHANNELS_QUERY_KEY,
    queryFn: ({ signal }) =>
      http.get<SlackAppAvailableChannelsResponse>(AVAILABLE_CHANNELS_ROUTE, {
        query: autojoin ? { autojoin: true } : undefined,
        signal,
      }),
    retry: false,
    cacheTime: 0,
    refetchOnWindowFocus: false,
    keepPreviousData: true,
    enabled,
  });

  return {
    channels: query.data?.channels ?? EMPTY_AVAILABLE_CHANNELS,
    canAutojoin: query.data?.canAutojoin === true,
    isPreviousList: query.isPreviousData,
    isLoading: query.isLoading && enabled,
    isFetching: query.isFetching,
    isError: query.isError,
    isTruncated: query.data?.truncated ?? false,
    // react-query resolves a failed refetch and reports it through `isError`.
    refetch: () => void query.refetch(),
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
  | 'channel_not_joinable'
  | 'join_permission_required'
  | 'other';

export interface BindFailure {
  reason: BindFailureReason;
  message: string;
}

const KNOWN_BIND_REASONS: readonly string[] = [
  'not_a_member',
  'private_channel_access_required',
  'channel_taken',
  'channel_not_joinable',
  'join_permission_required',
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

export interface ChannelToBind {
  channelId: string;
  label: string;
  autojoin?: boolean;
}

export interface ChannelBindFailure extends ChannelToBind {
  failure: BindFailure;
}

export interface UseBindChannels {
  bindAll: (channels: ChannelToBind[]) => Promise<ChannelBindFailure[]>;
  isLoading: boolean;
}

/** Binds channels one at a time, so each gets the Relay's membership check and welcome post. */
export function useBindChannels(): UseBindChannels {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  const mutation = useMutation<
    { connected: ChannelToBind[]; failures: ChannelBindFailure[] },
    Error,
    ChannelToBind[]
  >({
    mutationFn: async (channels) => {
      const connected: ChannelToBind[] = [];
      const failures: ChannelBindFailure[] = [];
      for (const channel of channels) {
        try {
          const path = buildPath(BIND_CHANNEL_ROUTE, { channelId: channel.channelId });
          await http.post<SlackAppBindChannelResponse>(
            path,
            channel.autojoin ? { query: { autojoin: true } } : undefined
          );
          connected.push(channel);
        } catch (error) {
          failures.push({ ...channel, failure: toBindFailure(error) });
        }
      }
      return { connected, failures };
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: RELAY_APP_BINDINGS_QUERY_KEY }),
  });

  const bindAll = async (channels: ChannelToBind[]): Promise<ChannelBindFailure[]> => {
    const { connected, failures } = await mutation.mutateAsync(channels);
    if (connected.length > 0) {
      // mutateAsync resolves after onSettled's refetch, so the cache can name a pasted channel.
      const [{ channelId, label }] = connected;
      const binding = queryClient
        .getQueryData<{ bindings: SlackChannelBinding[] }>(ALL_BINDINGS_QUERY_KEY)
        ?.bindings.find(({ channel }) => channel === channelId);
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.nightshift.settings.apps.bindChannelsSuccessTitle', {
          defaultMessage:
            '{count, plural, one {{channel} connected} other {# Slack channels connected}}',
          values: {
            count: connected.length,
            channel: binding ? formatChannelLabel(binding) : label,
          },
        }),
        text: i18n.translate('xpack.nightshift.settings.apps.bindChannelsSuccessText', {
          defaultMessage:
            '@Elastic posted a confirmation in {count, plural, one {the channel} other {each channel}} and will answer mentions there.',
          values: { count: connected.length },
        }),
      });
    }
    return failures;
  };

  return { bindAll, isLoading: mutation.isLoading };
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
