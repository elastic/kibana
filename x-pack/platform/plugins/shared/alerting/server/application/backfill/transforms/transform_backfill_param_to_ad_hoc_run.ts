/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isString } from 'lodash';
import { isIntervalSchedule } from '@kbn/response-ops-scheduling-types';
import { decodeStoredApiKey, getUiamApiKeyId } from '@kbn/task-manager-plugin/server';
import type { DenormalizedAction } from '../../../rules_client';
import type { AdHocRunSO } from '../../../data/ad_hoc_run/types';
import { calculateRruleSchedule, calculateSchedule } from '../../../backfill_client/lib';
import { adHocRunStatus } from '../../../../common/constants';
import type { RuleDomain } from '../../rule/types';
import type { ScheduleBackfillParam } from '../methods/schedule/types';
import { backfillInitiator } from '../../../../common/constants';

export interface TransformBackfillResult {
  adHocRunSO: AdHocRunSO;
  truncated: boolean;
}

export const transformBackfillParamToAdHocRun = (
  param: ScheduleBackfillParam,
  rule: RuleDomain,
  actions: DenormalizedAction[],
  spaceId: string
): TransformBackfillResult => {
  const { schedule, truncated } = isIntervalSchedule(rule.schedule)
    ? calculateSchedule(rule.schedule.interval, param.ranges)
    : calculateRruleSchedule({
        rrule: rule.schedule.rrule,
        fallbackDtstart: rule.nextRun?.toISOString(),
        ranges: param.ranges,
      });
  const shouldRunActions = param.runActions !== undefined ? param.runActions : true;
  const uiamApiKeyId = getUiamApiKeyId(rule.uiamApiKey);
  const start = param.ranges[0].start;
  // Derive end from the actual schedule so it stays consistent when calculateSchedule truncates
  const end =
    schedule.length > 0
      ? schedule[schedule.length - 1].runAt
      : param.ranges[param.ranges.length - 1].end;

  return {
    adHocRunSO: {
      // Rules created with a raw user-created Cloud API key deliberately have no ES API key
      // (`rule.apiKey` is null); represent that with empty strings — the same no-key convention
      // Task Manager uses — so scheduling the backfill does not throw before the snapshotted
      // UIAM key below takes over. The ad hoc task runner treats an empty `apiKeyToUse` as
      // absent and falls back to `uiamApiKey` when building the fake request.
      apiKeyId: rule.apiKey ? decodeStoredApiKey(rule.apiKey).id : '',
      apiKeyToUse: rule.apiKey ?? '',
      // Snapshot the rule's UIAM API key (when present) so the ad hoc task runner
      // can authenticate the same way a regular rule run does in UIAM deployments.
      // `uiamApiKeyExternal` has to ride along: without it the backfill run would present a
      // user-created (external) Cloud key with the UIAM shared secret, which UIAM rejects.
      // The id rides along unencrypted so the invalidation task's in-use guard can see this
      // snapshot; without it a rule update would revoke the key this backfill still runs under.
      ...(rule.uiamApiKey ? { uiamApiKey: rule.uiamApiKey } : {}),
      ...(uiamApiKeyId ? { uiamApiKeyId } : {}),
      ...(rule.uiamApiKey && rule.uiamApiKeyExternal === true ? { uiamApiKeyExternal: true } : {}),
      createdAt: new Date().toISOString(),
      // rrule slices can have different lengths, so we use the first one
      duration: isIntervalSchedule(rule.schedule) ? rule.schedule.interval : schedule[0].interval,
      enabled: true,
      end,
      initiator: param.initiator ?? backfillInitiator.USER,
      initiatorId: param.initiatorId,
      rule: {
        name: rule.name,
        tags: rule.tags,
        alertTypeId: rule.alertTypeId,
        params: rule.params,
        apiKeyOwner: rule.apiKeyOwner,
        apiKeyCreatedByUser: rule.apiKeyCreatedByUser,
        actions: shouldRunActions ? actions : [],
        consumer: rule.consumer,
        enabled: rule.enabled,
        schedule: rule.schedule,
        createdBy: rule.createdBy,
        updatedBy: rule.updatedBy,
        createdAt: isString(rule.createdAt) ? rule.createdAt : rule.createdAt.toISOString(),
        updatedAt: isString(rule.updatedAt) ? rule.updatedAt : rule.updatedAt.toISOString(),
        revision: rule.revision,
      },
      spaceId,
      start,
      status: adHocRunStatus.PENDING,
      schedule,
    },
    truncated,
  };
};
