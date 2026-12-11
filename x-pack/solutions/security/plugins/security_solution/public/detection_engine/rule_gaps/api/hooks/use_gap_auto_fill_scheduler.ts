/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { useQuery, useMutation, useQueryClient } from '@kbn/react-query';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { DEFAULT_SPACE_ID } from '../../../../../common/constants';
import type {
  GapAutoFillScheduler,
  PatchGapAutoFillSchedulerRequestBodyInput,
  UpsertGapAutoFillSchedulerRequestBodyInput,
} from '../../../../../common/api/detection_engine/rule_gaps';
import { getGapAutoFillSchedulerId } from '../../../../../common/detection_engine/rule_gaps/constants';
import {
  getGapAutoFillScheduler,
  findGapAutoFillSchedulerLogs,
  patchGapAutoFillScheduler,
  upsertGapAutoFillScheduler,
} from '../api';
import type { GapAutoFillSchedulerResponse } from '../../types';
import { defaultRangeValue } from '../../constants';
import { getGapRange } from './utils';

const GET_GAP_AUTO_FILL_SCHEDULER_QUERY_KEY = ['GET', 'gap_auto_fill_scheduler'];

const transformGapAutoFillScheduler = (
  response: GapAutoFillScheduler
): GapAutoFillSchedulerResponse => {
  return {
    id: response.id,
    name: response.name,
    enabled: response.enabled,
    gapFillRange: response.gap_fill_range,
    maxBackfills: response.max_backfills,
    numRetries: response.num_retries,
    schedule: {
      interval: response.schedule.interval,
    },
    scope: response.scope,
    ruleTypes: response.rule_types,
    createdBy: response.created_by,
    updatedBy: response.updated_by,
    createdAt: response.created_at,
    updatedAt: response.updated_at,
    excludedReasons: response.excluded_reasons,
  };
};

const isNotFoundError = (error: unknown): boolean =>
  isHttpFetchError(error) && error.response?.status === 404;

/**
 * Fetches the gap auto fill scheduler of the current space from the Security Solution
 * public API. Resolves to `null` while no scheduler exists (the route answers 404), so that
 * state is data rather than an error: it is not logged, and react-query does not keep the
 * previously fetched scheduler next to it.
 */
export const useGetGapAutoFillScheduler = (options?: { enabled?: boolean }) => {
  const enabled = options?.enabled ?? true;

  return useQuery<GapAutoFillSchedulerResponse | null, Error>(
    GET_GAP_AUTO_FILL_SCHEDULER_QUERY_KEY,
    async ({ signal }) => {
      try {
        const response = await getGapAutoFillScheduler({ signal });
        return transformGapAutoFillScheduler(response);
      } catch (error) {
        if (isNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },
    { enabled, refetchOnWindowFocus: false, retry: false }
  );
};

/**
 * Creates or replaces the gap auto fill scheduler of the current space. The server derives
 * the scheduler id, name, scope and rule types and defaults every omitted field.
 */
export const useUpsertGapAutoFillScheduler = () => {
  const queryClient = useQueryClient();

  return useMutation(
    async (body: UpsertGapAutoFillSchedulerRequestBodyInput) => {
      const response = await upsertGapAutoFillScheduler(body);
      return transformGapAutoFillScheduler(response);
    },
    {
      mutationKey: ['PUT', 'gap_auto_fill_scheduler'],
      onSettled: () => {
        queryClient.invalidateQueries(GET_GAP_AUTO_FILL_SCHEDULER_QUERY_KEY);
      },
    }
  );
};

/**
 * Changes the given settings of the existing gap auto fill scheduler of the current space and
 * keeps the rest.
 */
export const usePatchGapAutoFillScheduler = () => {
  const queryClient = useQueryClient();

  return useMutation(
    async (body: PatchGapAutoFillSchedulerRequestBodyInput) => {
      const response = await patchGapAutoFillScheduler(body);
      return transformGapAutoFillScheduler(response);
    },
    {
      mutationKey: ['PATCH', 'gap_auto_fill_scheduler'],
      onSettled: () => {
        queryClient.invalidateQueries(GET_GAP_AUTO_FILL_SCHEDULER_QUERY_KEY);
      },
    }
  );
};

export const useFindGapAutoFillSchedulerLogs = ({
  page,
  perPage,
  sortField,
  sortDirection,
  statuses,
  enabled,
  staleTime,
}: {
  page: number;
  perPage: number;
  sortField: string;
  sortDirection: string;
  statuses: string[];
  enabled: boolean;
  staleTime?: number;
}) => {
  const spaceId = useSpaceId();
  const schedulerId = getGapAutoFillSchedulerId(spaceId ?? DEFAULT_SPACE_ID);

  return useQuery(
    [
      'GET',
      'gap_auto_fill_scheduler_logs',
      schedulerId,
      page,
      perPage,
      sortField,
      sortDirection,
      ...statuses,
    ],
    async ({ signal }) => {
      const { start, end } = getGapRange(defaultRangeValue);

      const response = await findGapAutoFillSchedulerLogs({
        id: schedulerId,
        signal,
        start,
        end,
        page,
        perPage,
        sortField,
        sortDirection,
        statuses,
      });

      return {
        data: response?.data?.map((log) => ({
          id: log.id,
          timestamp: log.timestamp,
          status: log.status,
          message: log.message,
          results: log.results?.map((result) => ({
            ruleId: result.rule_id,
            processedGaps: result.processed_gaps,
            status: result.status,
            error: result.error,
          })),
        })),
        total: response.total,
        page: response.page,
        perPage: response.per_page,
      };
    },
    {
      enabled,
      staleTime,
    }
  );
};
