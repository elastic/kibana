/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { isEqual, sortBy } from 'lodash';
import type { KibanaRequest } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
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

const ruleTypeKey = ({ type, consumer }: { type: string; consumer: string }) =>
  `${type}:${consumer}`;

/**
 * Compares the stored scheduler with the attributes an upsert would write. When they match
 * the upsert is a no-op, which keeps the underlying task (and its schedule) untouched.
 */
export const isGapAutoFillSchedulerUpToDate = (
  existing: GapAutoFillSchedulerResponse,
  attributes: SecurityGapAutoFillSchedulerAttributes
): boolean =>
  existing.name === attributes.name &&
  existing.enabled === attributes.enabled &&
  existing.schedule.interval === attributes.schedule.interval &&
  existing.gapFillRange === attributes.gapFillRange &&
  existing.maxBackfills === attributes.maxBackfills &&
  existing.numRetries === attributes.numRetries &&
  isEqual([...existing.scope].sort(), [...attributes.scope].sort()) &&
  isEqual(
    sortBy(existing.ruleTypes.map(ruleTypeKey)),
    sortBy(attributes.ruleTypes.map(ruleTypeKey))
  ) &&
  isEqual(
    [...(existing.excludedReasons ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS)].sort(),
    [...attributes.excludedReasons].sort()
  );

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
 * Creates the space's scheduler if it does not exist, updates it if the requested attributes
 * differ from the stored ones, and otherwise returns it untouched.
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

  if (!existing) {
    return rulesClient.createGapAutoFillScheduler({ id, ...attributes, request });
  }
  if (isGapAutoFillSchedulerUpToDate(existing, attributes)) {
    return existing;
  }
  return rulesClient.updateGapAutoFillScheduler({ id, ...attributes, request });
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
