/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import dateMath from '@kbn/datemath';
import type { KibanaRequest } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import { parseDuration } from '@kbn/alerting-plugin/common';
import type { GapAutoFillSchedulerResponse } from '@kbn/alerting-plugin/server/application/gaps/auto_fill_scheduler/result/types';
import { ProductFeatureKey } from '@kbn/security-solution-features/keys';
import type { ILicense } from '@kbn/licensing-types';
import type { ProductFeaturesService } from '../../../product_features_service';
import type {
  GapAutoFillScheduler,
  UpsertGapAutoFillSchedulerRequestBody,
} from '../../../../../common/api/detection_engine/rule_gaps';
import {
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_GAP_FILL_RANGE,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_INTERVAL,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_NAME,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_SCOPE,
  MAX_GAP_AUTO_FILL_SCHEDULER_INTERVAL_MS,
  MAX_GAP_AUTO_FILL_SCHEDULER_LOOKBACK_DAYS,
  MIN_GAP_AUTO_FILL_SCHEDULER_INTERVAL_MS,
  getGapAutoFillSchedulerId,
  getGapAutoFillSchedulerRuleTypes,
} from '../../../../../common/detection_engine/rule_gaps/constants';

export const GAP_AUTO_FILL_SCHEDULER_NOT_FOUND_MESSAGE = 'Gap auto fill scheduler not found';

export const GAP_AUTO_FILL_SCHEDULER_LICENSE_ERROR_MESSAGE =
  'Gap auto fill scheduler requires an Enterprise license';

export const GAP_AUTO_FILL_SCHEDULER_PRODUCT_FEATURE_ERROR_MESSAGE =
  'Gap auto fill scheduler is not available in this product tier';

/**
 * The gap auto fill scheduler is an Enterprise feature gated behind the
 * `rule_gaps_auto_fill` product feature, mirroring `canAccessGapAutoFill` in the UI.
 * Throws a 403 when the current deployment does not satisfy either requirement.
 */
export const ensureGapAutoFillSchedulerAccess = ({
  license,
  productFeaturesService,
}: {
  license: ILicense;
  productFeaturesService: ProductFeaturesService;
}): void => {
  if (!license.hasAtLeast('enterprise')) {
    throw Boom.forbidden(GAP_AUTO_FILL_SCHEDULER_LICENSE_ERROR_MESSAGE);
  }
  if (!productFeaturesService.isEnabled(ProductFeatureKey.ruleGapsAutoFill)) {
    throw Boom.forbidden(GAP_AUTO_FILL_SCHEDULER_PRODUCT_FEATURE_ERROR_MESSAGE);
  }
};

/**
 * The full set of scheduler attributes the Security Solution manages. Everything the caller
 * does not provide takes its Security default; id, name, scope and rule types are never
 * taken from the request.
 */
export interface SecurityGapAutoFillSchedulerAttributes {
  name: string;
  enabled: boolean;
  schedule: { interval: string };
  gapFillRange: string;
  maxBackfills: number;
  numRetries: number;
  scope: string[];
  ruleTypes: Array<{ type: string; consumer: string }>;
  excludedReasons: GapAutoFillScheduler['excluded_reasons'];
}

export const buildGapAutoFillSchedulerAttributes = (
  body: UpsertGapAutoFillSchedulerRequestBody
): SecurityGapAutoFillSchedulerAttributes => ({
  name: DEFAULT_GAP_AUTO_FILL_SCHEDULER_NAME,
  enabled: body.enabled,
  schedule: { interval: body.schedule?.interval ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_INTERVAL },
  gapFillRange: body.gap_fill_range ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_GAP_FILL_RANGE,
  maxBackfills: body.max_backfills ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS,
  numRetries: body.num_retries ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES,
  scope: DEFAULT_GAP_AUTO_FILL_SCHEDULER_SCOPE,
  ruleTypes: getGapAutoFillSchedulerRuleTypes(),
  excludedReasons: body.excluded_reasons ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS,
});

/**
 * Applies the same semantic checks as the internal alerting scheduler API, plus upper bounds
 * it lacks: the schedule interval must be a valid duration between one minute and the lookback
 * window, and the gap fill range must be a valid date math expression in the past that does not
 * look back further than the backfill limit. Throws a 400 otherwise.
 *
 * Values the request leaves unchanged on an existing scheduler are not re-checked, except when
 * the request re-enables a disabled scheduler. A stored value was accepted when it was written
 * (possibly by the internal API, which has fewer bounds); rejecting it on every write would
 * leave a scheduler that can no longer be disabled through this API, while re-enabling it is
 * the moment an invalid schedule would start doing harm.
 */
export const validateGapAutoFillSchedulerAttributes = (
  {
    enabled,
    schedule,
    gapFillRange,
  }: Pick<SecurityGapAutoFillSchedulerAttributes, 'enabled' | 'schedule' | 'gapFillRange'>,
  existing?: Pick<GapAutoFillSchedulerResponse, 'enabled' | 'schedule' | 'gapFillRange'>
): void => {
  const isReenabling = existing !== undefined && !existing.enabled && enabled;
  const keepsStoredValue = (stored: string | undefined, requested: string): boolean =>
    existing !== undefined && !isReenabling && stored === requested;

  if (!keepsStoredValue(existing?.schedule.interval, schedule.interval)) {
    validateScheduleInterval(schedule.interval);
  }
  if (!keepsStoredValue(existing?.gapFillRange, gapFillRange)) {
    validateGapFillRange(gapFillRange);
  }
};

const validateScheduleInterval = (interval: string): void => {
  let intervalMs: number;
  try {
    intervalMs = parseDuration(interval);
  } catch (err) {
    throw Boom.badRequest(`schedule.interval is invalid: ${(err as Error).message}`);
  }
  if (intervalMs < MIN_GAP_AUTO_FILL_SCHEDULER_INTERVAL_MS) {
    throw Boom.badRequest('schedule.interval must be at least 1 minute');
  }
  if (intervalMs > MAX_GAP_AUTO_FILL_SCHEDULER_INTERVAL_MS) {
    throw Boom.badRequest(
      `schedule.interval cannot exceed ${MAX_GAP_AUTO_FILL_SCHEDULER_LOOKBACK_DAYS} days`
    );
  }
};

const validateGapFillRange = (gapFillRange: string): void => {
  const now = new Date();
  const parsedRange = dateMath.parse(gapFillRange, { forceNow: now });
  if (!parsedRange || !parsedRange.isValid()) {
    throw Boom.badRequest('gap_fill_range is invalid');
  }
  if (parsedRange.isAfter(now)) {
    throw Boom.badRequest('gap_fill_range cannot be in the future');
  }
  const lookbackLimit = dateMath.parse(`now-${MAX_GAP_AUTO_FILL_SCHEDULER_LOOKBACK_DAYS}d`, {
    forceNow: now,
  });
  if (lookbackLimit && parsedRange.isBefore(lookbackLimit)) {
    throw Boom.badRequest(
      `gap_fill_range cannot look back more than ${MAX_GAP_AUTO_FILL_SCHEDULER_LOOKBACK_DAYS} days`
    );
  }
};

const isNotFoundError = (err: unknown): boolean =>
  Boom.isBoom(err) && err.output.statusCode === 404;

/**
 * Returns the scheduler of the given space, or `undefined` when none exists.
 */
export const findGapAutoFillScheduler = async ({
  rulesClient,
  spaceId,
}: {
  rulesClient: RulesClient;
  spaceId: string;
}): Promise<GapAutoFillSchedulerResponse | undefined> => {
  try {
    return await rulesClient.getGapAutoFillScheduler({
      id: getGapAutoFillSchedulerId(spaceId),
    });
  } catch (err) {
    if (isNotFoundError(err)) {
      return undefined;
    }
    throw err;
  }
};

/**
 * Creates the space's scheduler if it does not exist and otherwise updates it. Both go through
 * alerting's rules client, which owns the scheduler task: it keeps an unchanged task's schedule,
 * refreshes the task's API key to the caller's, removes the task on disable and refuses with a
 * 409 to enable over a task owned by a scheduler in another space.
 */
export const upsertGapAutoFillScheduler = async ({
  rulesClient,
  spaceId,
  request,
  body,
}: {
  rulesClient: RulesClient;
  spaceId: string;
  request: KibanaRequest;
  body: UpsertGapAutoFillSchedulerRequestBody;
}): Promise<GapAutoFillSchedulerResponse> => {
  const id = getGapAutoFillSchedulerId(spaceId);
  const attributes = buildGapAutoFillSchedulerAttributes(body);
  const existing = await findGapAutoFillScheduler({ rulesClient, spaceId });
  validateGapAutoFillSchedulerAttributes(attributes, existing);

  if (!existing) {
    return rulesClient.createGapAutoFillScheduler({ id, ...attributes, request });
  }
  return rulesClient.updateGapAutoFillScheduler({ id, ...attributes, request });
};

/**
 * Deletes the space's scheduler, its task and its backfills through alerting's rules client,
 * returning the deleted scheduler or `undefined` when none exists.
 */
export const deleteGapAutoFillScheduler = async ({
  rulesClient,
  spaceId,
}: {
  rulesClient: RulesClient;
  spaceId: string;
}): Promise<GapAutoFillSchedulerResponse | undefined> => {
  const existing = await findGapAutoFillScheduler({ rulesClient, spaceId });
  if (!existing) {
    return undefined;
  }
  await rulesClient.deleteGapAutoFillScheduler({ id: existing.id });
  return existing;
};

export const transformGapAutoFillScheduler = (
  scheduler: GapAutoFillSchedulerResponse
): GapAutoFillScheduler => ({
  id: scheduler.id,
  name: scheduler.name,
  enabled: scheduler.enabled,
  schedule: { interval: scheduler.schedule.interval },
  gap_fill_range: scheduler.gapFillRange,
  max_backfills: scheduler.maxBackfills,
  num_retries: scheduler.numRetries,
  rule_types: scheduler.ruleTypes,
  scope: scheduler.scope,
  excluded_reasons: scheduler.excludedReasons ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS,
  created_by: scheduler.createdBy,
  updated_by: scheduler.updatedBy,
  created_at: scheduler.createdAt,
  updated_at: scheduler.updatedAt,
});
