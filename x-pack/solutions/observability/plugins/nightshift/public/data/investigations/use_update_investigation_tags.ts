/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import {
  SHARED_INVESTIGATIONS_API_VERSION,
  SHARED_INVESTIGATIONS_TAGS_BULK_UPDATE_URL,
  sharedInvestigationTagsUrl,
  sharedInvestigationTeamUrl,
} from './shared_investigations_api';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';

export interface TagChange {
  add?: string[];
  remove?: string[];
}

interface BulkResponse {
  results: Array<{ id: string; ok: boolean; error?: string }>;
}

/**
 * Adds and removes tags on one investigation, or on several. Adding a suggested tag confirms it;
 * removing one dismisses it. Lists and tag counts are refetched afterwards.
 */
export const useUpdateInvestigationTags = () => {
  const { http, notifications } = useKibana().services;
  const queryClient = useQueryClient();

  const refresh = useCallback(
    () => queryClient.invalidateQueries(NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY),
    [queryClient]
  );

  const showError = useCallback(
    (error: unknown) => {
      const body = (error as { body?: { message?: string } })?.body;
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.nightshift.tags.updateFailed', {
          defaultMessage: 'Could not update the tags',
        }),
        text: body?.message ?? (error instanceof Error ? error.message : undefined),
      });
    },
    [notifications]
  );

  const updateTags = useCallback(
    async (id: string, change: TagChange): Promise<boolean> => {
      try {
        await http.put(sharedInvestigationTagsUrl(id), {
          version: SHARED_INVESTIGATIONS_API_VERSION,
          body: JSON.stringify(change),
        });
        await refresh();
        return true;
      } catch (error) {
        showError(error);
        return false;
      }
    },
    [http, refresh, showError]
  );

  const bulkUpdateTags = useCallback(
    async (ids: string[], change: TagChange): Promise<BulkResponse | undefined> => {
      try {
        const response = await http.post<BulkResponse>(SHARED_INVESTIGATIONS_TAGS_BULK_UPDATE_URL, {
          version: SHARED_INVESTIGATIONS_API_VERSION,
          body: JSON.stringify({ ids, ...change }),
        });
        await refresh();
        const failed = response.results.filter(({ ok }) => !ok).length;
        if (failed > 0) {
          notifications.toasts.addWarning(
            i18n.translate('xpack.nightshift.tags.bulkPartial', {
              defaultMessage: 'Updated {ok} investigations; {failed} failed.',
              values: { ok: response.results.length - failed, failed },
            })
          );
        } else {
          notifications.toasts.addSuccess(
            i18n.translate('xpack.nightshift.tags.bulkDone', {
              defaultMessage:
                'Updated {count, plural, one {# investigation} other {# investigations}}.',
              values: { count: response.results.length },
            })
          );
        }
        return response;
      } catch (error) {
        showError(error);
        return undefined;
      }
    },
    [http, notifications, refresh, showError]
  );

  /** Sets (or with null clears) the team of one investigation; a person's choice, so confirmed. */
  const setTeam = useCallback(
    async (id: string, team: string | null, options: { automatic?: boolean } = {}) => {
      try {
        await http.put(sharedInvestigationTeamUrl(id), {
          version: SHARED_INVESTIGATIONS_API_VERSION,
          body: JSON.stringify({ team, ...(options.automatic ? { automatic: true } : {}) }),
        });
        await refresh();
        return true;
      } catch (error) {
        showError(error);
        return false;
      }
    },
    [http, refresh, showError]
  );

  return { updateTags, bulkUpdateTags, setTeam };
};
