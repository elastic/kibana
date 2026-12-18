/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQueries, useQueryClient } from '@kbn/react-query';
import { useState } from 'react';
import type {
  ResolveReviewItemResponse,
  ReviewItemOutcomeResponse,
} from '../../../common/http_api/review_items';
import { getReviewItemOutcome, resolveReviewItem } from '../api/review_items';
import { getErrorMessage } from '../utils/get_error_message';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

const OUTCOME_POLL_MS = 1000;
const MAX_OUTCOME_WAIT_MS = 30_000;

interface ResolveReviewItemArgs {
  reviewItemId: string;
  keepId: string;
}

interface StartedChange {
  id: string;
  startedAt: number;
}

interface UseResolveReviewItemResult {
  resolve: (args: ResolveReviewItemArgs) => void;
  /** The picks that are being sent. */
  sending: ResolveReviewItemArgs[];
}

/** Keeps the picked fact of a review item, and says how the change ended while the caller is mounted. */
export const useResolveReviewItem = (aiIndexId: string): UseResolveReviewItemResult => {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();
  const [sending, setSending] = useState<ResolveReviewItemArgs[]>([]);
  const [started, setStarted] = useState<StartedChange[]>([]);

  const refreshReviewItems = () =>
    queryClient.invalidateQueries({
      queryKey: contextEngineQueryKeys.aiIndex.reviewItems(aiIndexId),
    });

  const stopFollowing = (id: string) => {
    setStarted((changes) => changes.filter((change) => change.id !== id));
    return Promise.all([
      refreshReviewItems(),
      queryClient.invalidateQueries({
        queryKey: contextEngineQueryKeys.aiIndex.listKiPrefix(aiIndexId),
      }),
    ]);
  };

  const report = ({ outcome, error }: ReviewItemOutcomeResponse) => {
    if (outcome === 'resolved') {
      notifications.toasts.addSuccess(
        i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.resolvedToast', {
          defaultMessage: 'Review item resolved',
        })
      );
      return;
    }
    if (outcome === 'resolving') {
      notifications.toasts.addInfo(
        i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.stillResolvingToast', {
          defaultMessage: 'The change is still being applied',
        })
      );
      return;
    }
    if (outcome === 'closed') {
      notifications.toasts.addInfo(
        i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.closedToast', {
          defaultMessage: 'The review item was closed before the change was applied',
        })
      );
      return;
    }
    notifications.toasts.addDanger({
      title: i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.notAppliedToast', {
        defaultMessage: 'The change was not applied',
      }),
      ...(error !== undefined && { text: error }),
    });
  };

  useQueries({
    queries: started.map(({ id, startedAt }) => ({
      queryKey: contextEngineQueryKeys.aiIndex.reviewItemOutcome(aiIndexId, id),
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        getReviewItemOutcome(http, { aiIndexId, reviewItemId: id, signal }),
      refetchInterval: OUTCOME_POLL_MS,
      retry: false,
      onSuccess: (latest: ReviewItemOutcomeResponse) => {
        const isUndecided = latest.outcome === 'resolving' || latest.outcome === 'pending';
        if (isUndecided && Date.now() - startedAt < MAX_OUTCOME_WAIT_MS) {
          return;
        }
        report(latest);
        return stopFollowing(id);
      },
      onError: (error: unknown) => {
        notifications.toasts.addDanger({
          title: i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.outcomeErrorToast', {
            defaultMessage: 'Could not read how the change ended',
          }),
          text: getErrorMessage(error),
        });
        return stopFollowing(id);
      },
    })),
  });

  const { mutate } = useMutation<ResolveReviewItemResponse, Error, ResolveReviewItemArgs>({
    mutationFn: ({ reviewItemId, keepId }) =>
      resolveReviewItem(http, { aiIndexId, reviewItemId, keepId }),
    onMutate: (pick) => setSending((picks) => [...picks, pick]),
    onSuccess: ({ id }) => {
      setStarted((changes) => [...changes, { id, startedAt: Date.now() }]);
      return refreshReviewItems();
    },
    onError: (error) => {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.resolveErrorToast', {
          defaultMessage: 'Could not resolve the review item',
        }),
        text: getErrorMessage(error),
      });
      return refreshReviewItems();
    },
    onSettled: (_data, _error, pick) =>
      setSending((picks) => picks.filter((sent) => sent !== pick)),
  });

  return { resolve: mutate, sending };
};
