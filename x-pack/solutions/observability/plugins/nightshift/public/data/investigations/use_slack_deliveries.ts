/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isHttpFetchError } from '@kbn/core-http-browser';
import type { NightshiftInvestigationsPublicStart } from '@kbn/nightshift-investigations-plugin/public';
import { useQuery } from '@kbn/react-query';
import { slackDeliveriesQueryKey } from '../query_keys';

const endpoint = 'GET /internal/nightshift/investigations/{id}/slack_deliveries';

export const getSlackDeliveryHttpStatus = (error: unknown): number | undefined =>
  isHttpFetchError(error) ? error.response?.status : undefined;

export const isSlackDeliveryInaccessible = (error: unknown): boolean => {
  const status = getSlackDeliveryHttpStatus(error);
  return status === 403 || status === 404;
};

/** Reads recorded Slack outcomes and refreshes while the flyout is open. */
export const useSlackDeliveries = ({
  investigationsClient,
  investigationId,
  executionId,
  firstReceiptPollUntil,
}: {
  investigationsClient: NightshiftInvestigationsPublicStart['investigationsClient'];
  investigationId: string;
  executionId?: string;
  firstReceiptPollUntil?: number;
}) =>
  useQuery({
    queryKey: slackDeliveriesQueryKey(investigationId, executionId),
    queryFn: async ({ signal }) => {
      const result = await investigationsClient.fetch(endpoint, {
        params: {
          path: { id: investigationId },
          ...(executionId && { query: { executionId } }),
        },
        signal: signal ?? null,
      });
      if (!Array.isArray(result?.deliveries)) {
        throw new Error('Invalid Slack delivery status response');
      }
      return result;
    },
    retry: false,
    // Dispatch, investigation completion, and the failure sweep can record receipts at different times.
    refetchInterval: (result, query) => {
      if (isSlackDeliveryInaccessible(query.state.error)) return false;
      const awaitingFirstReceipt =
        result?.deliveries.length === 0 &&
        firstReceiptPollUntil !== undefined &&
        Date.now() < firstReceiptPollUntil;
      return awaitingFirstReceipt || result?.deliveries.some(({ status }) => status === 'sending')
        ? 5_000
        : 30_000;
    },
  });
