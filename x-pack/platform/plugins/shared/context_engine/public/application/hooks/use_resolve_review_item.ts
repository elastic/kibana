/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMutation, useQueryClient } from '@kbn/react-query';
import type { ReviewItemOutcomeResponse } from '../../../common/http_api/review_items';
import { getReviewItemOutcome, resolveReviewItem } from '../api/review_items';
import { getErrorMessage } from '../utils/get_error_message';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

const OUTCOME_POLL_MS = 1000;
const MAX_OUTCOME_POLLS = 30;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ResolveReviewItemArgs {
  reviewItemId: string;
  keepId: string;
}

interface UseResolveReviewItemResult {
  resolve: (args: ResolveReviewItemArgs) => void;
  /** The review item and fact of the pick that is being applied. */
  resolving: ResolveReviewItemArgs | undefined;
}

/** Keeps the picked fact of a review item, and waits for the change to be applied. */
export const useResolveReviewItem = (aiIndexId: string): UseResolveReviewItemResult => {
  const {
    services: { http, notifications },
  } = useKibana();
  const queryClient = useQueryClient();

  const { mutate, isLoading, variables } = useMutation<
    ReviewItemOutcomeResponse,
    Error,
    ResolveReviewItemArgs
  >({
    mutationFn: async ({ reviewItemId, keepId }) => {
      const { id } = await resolveReviewItem(http, { aiIndexId, reviewItemId, keepId });
      for (let poll = 0; poll < MAX_OUTCOME_POLLS; poll++) {
        await wait(OUTCOME_POLL_MS);
        const outcome = await getReviewItemOutcome(http, { aiIndexId, reviewItemId: id });
        if (outcome.outcome !== 'resolving') {
          return outcome;
        }
      }
      return { outcome: 'resolving' };
    },
    onSuccess: ({ outcome, error }) => {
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
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.notAppliedToast', {
          defaultMessage: 'The change was not applied',
        }),
        ...(error !== undefined && { text: error }),
      });
    },
    onError: (error) => {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.contextEngine.aiIndexDetail.reviewItems.resolveErrorToast', {
          defaultMessage: 'Could not resolve the review item',
        }),
        text: getErrorMessage(error),
      });
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: contextEngineQueryKeys.aiIndex.reviewItems(aiIndexId),
        }),
        queryClient.invalidateQueries({
          queryKey: contextEngineQueryKeys.aiIndex.listKiPrefix(aiIndexId),
        }),
      ]),
  });

  return { resolve: mutate, resolving: isLoading ? variables : undefined };
};
