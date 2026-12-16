/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type {
  SlackAppChannelRulesResponse,
  SlackAppSaveChannelRulesBody,
  SlackChannelRule,
} from '@kbn/elastic-apps-common';
import { useKibana } from '../../hooks/use_kibana';
import { getFormattedError } from '../../common/errors';

const CHANNEL_RULES_ROUTE = '/internal/elastic_apps/slack/channel_rules';

export const RELAY_APP_CHANNEL_RULES_QUERY_KEY = ['relayAppChannelRules'] as const;

const EMPTY_RULES: SlackChannelRule[] = [];

export interface UseChannelRules {
  rules: SlackChannelRule[];
  revision: string;
  canAutojoin: boolean;
  isUnsupported: boolean;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

export function useChannelRules({ enabled = true }: { enabled?: boolean } = {}): UseChannelRules {
  const {
    services: { http },
  } = useKibana();

  const query = useQuery<SlackAppChannelRulesResponse, Error>({
    queryKey: RELAY_APP_CHANNEL_RULES_QUERY_KEY,
    queryFn: ({ signal }) =>
      http.get<SlackAppChannelRulesResponse>(CHANNEL_RULES_ROUTE, { signal }),
    retry: false,
    refetchOnWindowFocus: false,
    enabled,
  });

  return {
    rules: query.data?.rules ?? EMPTY_RULES,
    revision: query.data?.revision ?? '',
    canAutojoin: query.data?.canAutojoin === true,
    isUnsupported: query.data?.unsupported === true,
    isLoading: query.isLoading && enabled,
    isError: query.isError,
    refetch: () => void query.refetch(),
  };
}

export type SaveChannelRulesResult = 'saved' | 'stale' | 'failed';

export interface UseSaveChannelRules {
  save: (body: SlackAppSaveChannelRulesBody) => Promise<SaveChannelRulesResult>;
  isLoading: boolean;
}

const isStaleRevision = (error: unknown): boolean =>
  (error as { body?: { statusCode?: number } }).body?.statusCode === 409;

export function useSaveChannelRules(): UseSaveChannelRules {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  const mutation = useMutation<SlackAppChannelRulesResponse, Error, SlackAppSaveChannelRulesBody>({
    mutationFn: (body) =>
      http.put<SlackAppChannelRulesResponse>(CHANNEL_RULES_ROUTE, {
        body: JSON.stringify(body),
      }),
    onSuccess: (saved) => queryClient.setQueryData(RELAY_APP_CHANNEL_RULES_QUERY_KEY, saved),
    onError: (error) => {
      if (isStaleRevision(error)) {
        void queryClient.invalidateQueries({ queryKey: RELAY_APP_CHANNEL_RULES_QUERY_KEY });
        return;
      }
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.settings.apps.saveChannelRulesError', {
          defaultMessage: 'Failed to save the Slack channel rules',
        }),
      });
    },
  });

  const save = async (body: SlackAppSaveChannelRulesBody): Promise<SaveChannelRulesResult> => {
    try {
      await mutation.mutateAsync(body);
      return 'saved';
    } catch (error) {
      return isStaleRevision(error) ? 'stale' : 'failed';
    }
  };

  return { save, isLoading: mutation.isLoading };
}
