/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  INTERNAL_ALERTING_BACKFILL_API_PATH,
  INTERNAL_ALERTING_BACKFILL_FIND_API_PATH,
  INTERNAL_ALERTING_BACKFILL_SCHEDULE_API_PATH,
  INTERNAL_ALERTING_GAPS_GET_RULES_API_PATH,
  INTERNAL_ALERTING_GAPS_GET_SUMMARY_BY_RULE_IDS_API_PATH,
  INTERNAL_ALERTING_GAPS_FILL_BY_ID_API_PATH,
  INTERNAL_ALERTING_GAPS_FIND_API_PATH,
  INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH,
  gapFillStatus,
} from '@kbn/alerting-plugin/common';
import type { FindBackfillResponseBody } from '@kbn/alerting-plugin/common/routes/backfill/apis/find';
import type { ScheduleBackfillResponseBody } from '@kbn/alerting-plugin/common/routes/backfill/apis/schedule';
import type { GetGapsSummaryByRuleIdsResponseBody } from '@kbn/alerting-plugin/common/routes/gaps/apis/get_gaps_summary_by_rule_ids';
import type { GetRuleIdsWithGapResponseBody } from '@kbn/alerting-plugin/common/routes/gaps/apis/get_rules_with_gaps';
import type { FindGapsResponseBody } from '@kbn/alerting-plugin/common/routes/gaps/apis/find';
import type { FillGapByIdResponseV1 } from '@kbn/alerting-plugin/common/routes/gaps/apis/fill';
import type { GapAutoFillSchedulerLogsResponseBodyV1 } from '@kbn/alerting-plugin/common/routes/gaps/apis/gap_auto_fill_scheduler';
import dateMath from '@kbn/datemath';
import { KibanaServices } from '../../../common/lib/kibana';
import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '../../../../common/constants';
import type {
  DeleteGapAutoFillSchedulerResponse,
  GetGapAutoFillSchedulerResponse,
  PatchGapAutoFillSchedulerRequestBodyInput,
  PatchGapAutoFillSchedulerResponse,
  UpsertGapAutoFillSchedulerRequestBodyInput,
  UpsertGapAutoFillSchedulerResponse,
} from '../../../../common/api/detection_engine/rule_gaps';
import type { GapReasonType, GapStatus, ScheduleBackfillProps } from '../types';

/**
 * Schedule rules run over a specified time range
 *
 * @param ruleIds `rule_id`s of each rule to be backfilled
 * @param timeRange the time range over which the backfill should apply
 *
 * @throws An error if response is not OK
 */
export const scheduleRuleRun = async ({
  ruleIds,
  timeRange,
}: ScheduleBackfillProps): Promise<ScheduleBackfillResponseBody> => {
  const params = ruleIds.map((ruleId) => {
    return {
      rule_id: ruleId,
      ranges: [
        {
          start: timeRange.startDate.toISOString(),
          end: timeRange.endDate.toISOString(),
        },
      ],
    };
  });
  return KibanaServices.get().http.fetch<ScheduleBackfillResponseBody>(
    INTERNAL_ALERTING_BACKFILL_SCHEDULE_API_PATH,
    {
      method: 'POST',
      version: '2023-10-31',
      body: JSON.stringify(params),
    }
  );
};

/**
 * Find backfills for the given rule IDs
 * @param ruleIds string[]
 * @param signal? AbortSignal
 * @returns
 */
export const findBackfillsForRules = async ({
  ruleIds,
  page,
  perPage,
  signal,
  sortField = 'createdAt',
  sortOrder = 'desc',
  initiator,
}: {
  ruleIds?: string[];
  page: number;
  perPage: number;
  signal?: AbortSignal;
  sortField?: string;
  sortOrder?: string;
  initiator?: string;
}): Promise<FindBackfillResponseBody> =>
  KibanaServices.get().http.fetch<FindBackfillResponseBody>(
    INTERNAL_ALERTING_BACKFILL_FIND_API_PATH,
    {
      method: 'POST',
      query: {
        ...(ruleIds && ruleIds.length > 0 ? { rule_ids: ruleIds.join(',') } : {}),
        page,
        per_page: perPage,
        sort_field: sortField,
        sort_order: sortOrder,
        initiator,
      },
      signal,
    }
  );

/**
 * Delete backfill by ID
 * @param backfillId
 * @returns
 */
export const deleteBackfill = async ({ backfillId }: { backfillId: string }) => {
  return KibanaServices.get().http.fetch<FindBackfillResponseBody>(
    `${INTERNAL_ALERTING_BACKFILL_API_PATH}/${backfillId}`,
    {
      method: 'DELETE',
    }
  );
};

/**
 * Find rules with gaps
 * @param ruleIds string[]
 * @param signal? AbortSignal
 * @returns
 */
export const getRuleIdsWithGaps = async ({
  signal,
  start,
  end,
  gapFillStatuses = [gapFillStatus.UNFILLED],
  hasUnfilledIntervals,
  hasInProgressIntervals,
  hasFilledIntervals,
  excludedReasons,
  schedulerId,
}: {
  start: string;
  end: string;
  gapFillStatuses: string[];
  hasUnfilledIntervals?: boolean;
  hasInProgressIntervals?: boolean;
  hasFilledIntervals?: boolean;
  excludedReasons?: string[];
  signal?: AbortSignal;
  schedulerId?: string;
}): Promise<GetRuleIdsWithGapResponseBody> =>
  KibanaServices.get().http.fetch<GetRuleIdsWithGapResponseBody>(
    INTERNAL_ALERTING_GAPS_GET_RULES_API_PATH,
    {
      method: 'POST',
      body: JSON.stringify({
        start,
        end,
        highest_priority_gap_fill_statuses: gapFillStatuses,
        ...(hasUnfilledIntervals !== undefined && {
          has_unfilled_intervals: hasUnfilledIntervals,
        }),
        ...(hasInProgressIntervals !== undefined && {
          has_in_progress_intervals: hasInProgressIntervals,
        }),
        ...(hasFilledIntervals !== undefined && {
          has_filled_intervals: hasFilledIntervals,
        }),
        ...(excludedReasons?.length ? { excluded_reasons: excludedReasons } : {}),
        ...(schedulerId && { gap_auto_fill_scheduler_id: schedulerId }),
      }),
      signal,
    }
  );

/**
 * Find total gap info for the given rule IDs
 * @param ruleIds string[]
 * @param signal? AbortSignal
 * @returns
 */
export const getGapsSummaryByRuleIds = async ({
  signal,
  start,
  end,
  ruleIds,
  excludedReasons,
  schedulerId,
}: {
  start: string;
  end: string;
  ruleIds: string[];
  excludedReasons?: string[];
  signal?: AbortSignal;
  schedulerId?: string;
}): Promise<GetGapsSummaryByRuleIdsResponseBody> =>
  KibanaServices.get().http.fetch<GetGapsSummaryByRuleIdsResponseBody>(
    INTERNAL_ALERTING_GAPS_GET_SUMMARY_BY_RULE_IDS_API_PATH,
    {
      signal,
      method: 'POST',
      body: JSON.stringify({
        start,
        end,
        rule_ids: ruleIds,
        ...(excludedReasons?.length ? { excluded_reasons: excludedReasons } : {}),
        ...(schedulerId && { gap_auto_fill_scheduler_id: schedulerId }),
      }),
    }
  );

/**
 * Find gaps for the given rule ID
 * @param ruleIds string[]
 * @param signal? AbortSignal
 * @returns
 */
export const findGapsForRule = async ({
  ruleId,
  page,
  perPage,
  signal,
  sortField = '@timestamp',
  sortOrder = 'desc',
  start,
  end,
  statuses,
  excludedReasons,
}: {
  ruleId: string;
  page: number;
  perPage: number;
  start: string;
  end: string;
  statuses: GapStatus[];
  excludedReasons?: GapReasonType[];
  signal?: AbortSignal;
  sortField?: string;
  sortOrder?: string;
}): Promise<FindGapsResponseBody> => {
  const startDate = dateMath.parse(start);
  const endDate = dateMath.parse(end, { roundUp: true });

  return KibanaServices.get().http.fetch<FindGapsResponseBody>(
    INTERNAL_ALERTING_GAPS_FIND_API_PATH,
    {
      method: 'POST',
      body: JSON.stringify({
        rule_id: ruleId,
        page,
        per_page: perPage,
        sort_field: sortField,
        sort_order: sortOrder,
        start: startDate?.utc().toISOString(),
        end: endDate?.utc().toISOString(),
        statuses,
        ...(excludedReasons?.length ? { excluded_reasons: excludedReasons } : {}),
      }),
      signal,
    }
  );
};

/**
 * Fill gap by Id for the given rule ID
 * @param ruleIds string[]
 * @param signal? AbortSignal
 * @returns
 */
export const fillGapByIdForRule = async ({
  ruleId,
  gapId,
  signal,
}: {
  ruleId: string;
  gapId: string;
  signal?: AbortSignal;
}): Promise<FillGapByIdResponseV1> =>
  KibanaServices.get().http.fetch<FillGapByIdResponseV1>(
    INTERNAL_ALERTING_GAPS_FILL_BY_ID_API_PATH,
    {
      method: 'POST',
      query: {
        rule_id: ruleId,
        gap_id: gapId,
      },
      signal,
    }
  );

/**
 * Get the gap auto fill scheduler of the current space.
 * There is one scheduler per space, so no id is needed.
 *
 * @throws An error if response is not OK (404 when no scheduler exists yet)
 */
export const getGapAutoFillScheduler = async ({
  signal,
}: {
  signal?: AbortSignal;
} = {}): Promise<GetGapAutoFillSchedulerResponse> =>
  KibanaServices.get().http.fetch<GetGapAutoFillSchedulerResponse>(
    DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
    {
      method: 'GET',
      version: '2023-10-31',
      signal,
    }
  );

/**
 * Create or replace the gap auto fill scheduler of the current space.
 * Omitted optional fields take the Security Solution defaults on the server.
 */
export const upsertGapAutoFillScheduler = async (
  body: UpsertGapAutoFillSchedulerRequestBodyInput
): Promise<UpsertGapAutoFillSchedulerResponse> =>
  KibanaServices.get().http.fetch<UpsertGapAutoFillSchedulerResponse>(
    DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
    {
      method: 'PUT',
      version: '2023-10-31',
      body: JSON.stringify(body),
    }
  );

/**
 * Change the given settings of the existing gap auto fill scheduler of the current space and
 * keep the rest.
 */
export const patchGapAutoFillScheduler = async (
  body: PatchGapAutoFillSchedulerRequestBodyInput
): Promise<PatchGapAutoFillSchedulerResponse> =>
  KibanaServices.get().http.fetch<PatchGapAutoFillSchedulerResponse>(
    DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
    {
      method: 'PATCH',
      version: '2023-10-31',
      body: JSON.stringify(body),
    }
  );

/**
 * Delete the gap auto fill scheduler of the current space.
 */
export const deleteGapAutoFillScheduler = async (): Promise<DeleteGapAutoFillSchedulerResponse> =>
  KibanaServices.get().http.fetch<DeleteGapAutoFillSchedulerResponse>(
    DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
    {
      method: 'DELETE',
      version: '2023-10-31',
    }
  );

export const findGapAutoFillSchedulerLogs = async ({
  id,
  start,
  end,
  page,
  perPage,
  sortField,
  sortDirection,
  statuses,
  signal,
}: {
  id: string;
  start: string;
  end: string;
  page: number;
  perPage: number;
  sortField: string;
  sortDirection: string;
  statuses: string[];
  signal?: AbortSignal;
}): Promise<GapAutoFillSchedulerLogsResponseBodyV1> =>
  KibanaServices.get().http.fetch<GapAutoFillSchedulerLogsResponseBodyV1>(
    `${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${id}/logs`,
    {
      method: 'POST',
      signal,
      body: JSON.stringify({
        start,
        end,
        page,
        per_page: perPage,
        sort_field: sortField,
        sort_direction: sortDirection,
        ...(statuses && statuses.length > 0 && { statuses: [...statuses] }),
      }),
    }
  );
