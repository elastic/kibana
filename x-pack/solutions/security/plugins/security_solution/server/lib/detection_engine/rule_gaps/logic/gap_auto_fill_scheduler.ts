/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import dateMath from '@kbn/datemath';
import { isEqual } from 'lodash';
import type { KibanaRequest } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import { parseDuration } from '@kbn/alerting-plugin/common';
import { validateGapAutoFillSchedulerPayload } from '@kbn/alerting-plugin/common/routes/gaps/apis/gap_auto_fill_scheduler';
import type { GapAutoFillSchedulerResponse } from '@kbn/alerting-plugin/server/application/gaps/auto_fill_scheduler/result/types';
import { ProductFeatureKey } from '@kbn/security-solution-features/keys';
import type { ILicense } from '@kbn/licensing-types';
import type { ProductFeaturesService } from '../../../product_features_service';
import type {
  GapAutoFillScheduler,
  PatchGapAutoFillSchedulerRequestBody,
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
  getGapAutoFillSchedulerId,
  getGapAutoFillSchedulerRuleTypes,
} from '../../../../../common/detection_engine/rule_gaps/constants';

export const GAP_AUTO_FILL_SCHEDULER_NOT_FOUND_MESSAGE = 'Gap auto fill scheduler not found';

export const GAP_AUTO_FILL_SCHEDULER_LICENSE_ERROR_MESSAGE =
  'Gap auto fill scheduler requires an Enterprise license';

export const GAP_AUTO_FILL_SCHEDULER_PRODUCT_FEATURE_ERROR_MESSAGE =
  'Gap auto fill scheduler is not available in this product tier';

export const GAP_AUTO_FILL_SCHEDULER_EMPTY_PATCH_MESSAGE =
  'The request body must set at least one parameter';

export const GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE =
  'The gap auto fill scheduler was modified by a concurrent request. Retrieve it and retry.';

export const GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE =
  "The task id of this space's gap auto fill scheduler is owned by a scheduler created with the same id in another space through the internal alerting gap auto fill scheduler API. Disable or delete that scheduler, then retry.";

export const GAP_AUTO_FILL_SCHEDULER_RULE_TYPES_CONFLICT_MESSAGE =
  'Another gap auto fill scheduler in this space already covers Security Solution rule types. It was not created through this API and cannot be managed here: delete it through the API that created it (the internal alerting gap auto fill scheduler API), or remove the Security Solution rule types from it, then retry.';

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
 * The full set of scheduler attributes the Security Solution manages. Id, name, scope and rule
 * types are never taken from the request.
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

type StoredGapAutoFillScheduler = Pick<
  GapAutoFillSchedulerResponse,
  'enabled' | 'schedule' | 'gapFillRange' | 'maxBackfills' | 'numRetries' | 'excludedReasons'
>;

/**
 * Every field the request omits takes its stored value when `existing` is given (`PATCH`) and
 * its Security default otherwise (`PUT`, which creates or replaces the scheduler).
 */
export const buildGapAutoFillSchedulerAttributes = (
  body: PatchGapAutoFillSchedulerRequestBody,
  existing?: StoredGapAutoFillScheduler
): SecurityGapAutoFillSchedulerAttributes => ({
  name: DEFAULT_GAP_AUTO_FILL_SCHEDULER_NAME,
  enabled: body.enabled ?? existing?.enabled ?? false,
  schedule: {
    interval:
      body.schedule?.interval ??
      existing?.schedule.interval ??
      DEFAULT_GAP_AUTO_FILL_SCHEDULER_INTERVAL,
  },
  gapFillRange:
    body.gap_fill_range ?? existing?.gapFillRange ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_GAP_FILL_RANGE,
  maxBackfills:
    body.max_backfills ?? existing?.maxBackfills ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS,
  numRetries:
    body.num_retries ?? existing?.numRetries ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES,
  scope: DEFAULT_GAP_AUTO_FILL_SCHEDULER_SCOPE,
  ruleTypes: getGapAutoFillSchedulerRuleTypes(),
  // Neither schema enforces uniqueness, so `["rule_disabled", "rule_disabled"]` is deduplicated
  excludedReasons: Array.from(
    new Set(
      body.excluded_reasons ??
        existing?.excludedReasons ??
        DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS
    )
  ),
});

/**
 * Applies the semantic checks of the internal alerting scheduler API through its exported
 * validator (valid date math, lookback within the backfill window, interval of at least one
 * minute) plus two bounds it lacks: the gap fill range must be in the past (a range of `now`
 * would look back zero seconds) and the interval cannot exceed the lookback window. Throws a
 * 400 otherwise.
 *
 * `PUT` sends the complete configuration, so everything is checked. A `PATCH` checks only the
 * values the request sets, except when it re-enables a disabled scheduler, which checks
 * everything: a stored value was accepted when it was written (possibly by the internal API,
 * which has fewer bounds), and rejecting it on every write would leave a scheduler that can no
 * longer be disabled through this API, while re-enabling it is the moment an invalid schedule
 * would start doing harm.
 */
export const validateGapAutoFillSchedulerAttributes = ({
  attributes,
  body,
  existing,
}: {
  attributes: Pick<
    SecurityGapAutoFillSchedulerAttributes,
    'schedule' | 'gapFillRange' | 'ruleTypes'
  >;
  body: Pick<PatchGapAutoFillSchedulerRequestBody, 'enabled' | 'schedule' | 'gap_fill_range'>;
  /** The scheduler a `PATCH` applies to; omitted for a `PUT`, which checks everything */
  existing?: Pick<GapAutoFillSchedulerResponse, 'enabled'>;
}): void => {
  const checksEverything = existing === undefined || (!existing.enabled && body.enabled === true);
  const interval = checksEverything || body.schedule?.interval !== undefined;
  const range = checksEverything || body.gap_fill_range !== undefined;
  if (!interval && !range) {
    return;
  }

  const alertingError = validateGapAutoFillSchedulerPayload(
    range ? attributes.gapFillRange : DEFAULT_GAP_AUTO_FILL_SCHEDULER_GAP_FILL_RANGE,
    interval ? attributes.schedule : { interval: DEFAULT_GAP_AUTO_FILL_SCHEDULER_INTERVAL },
    attributes.ruleTypes
  );
  if (alertingError) {
    throw Boom.badRequest(alertingError);
  }
  if (
    interval &&
    parseDuration(attributes.schedule.interval) > MAX_GAP_AUTO_FILL_SCHEDULER_INTERVAL_MS
  ) {
    throw Boom.badRequest(
      `schedule.interval cannot exceed ${MAX_GAP_AUTO_FILL_SCHEDULER_LOOKBACK_DAYS} days`
    );
  }
  if (range) {
    const now = new Date();
    const parsedRange = dateMath.parse(attributes.gapFillRange, { forceNow: now });
    if (!parsedRange?.isBefore(now)) {
      throw Boom.badRequest('gap_fill_range must be in the past');
    }
  }
};

const isNotFoundError = (err: unknown): boolean =>
  Boom.isBoom(err) && err.output.statusCode === 404;

const isConflictError = (err: unknown): err is Boom.Boom =>
  Boom.isBoom(err) && err.output.statusCode === 409;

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

const reflectsRequest = (
  scheduler: GapAutoFillSchedulerResponse,
  attributes: SecurityGapAutoFillSchedulerAttributes
): boolean =>
  scheduler.enabled === attributes.enabled &&
  scheduler.schedule.interval === attributes.schedule.interval &&
  scheduler.gapFillRange === attributes.gapFillRange &&
  scheduler.maxBackfills === attributes.maxBackfills &&
  scheduler.numRetries === attributes.numRetries &&
  isEqual(
    scheduler.excludedReasons ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS,
    attributes.excludedReasons
  );

/**
 * Alerting writes a scheduler's configuration and then reconciles its task in separate steps,
 * so two writes to the same scheduler can interleave into a stored state whose task does not
 * match it. Writes to a space's scheduler are therefore run one at a time within this Kibana
 * process; writes from other nodes are still caught by the read-back checks below.
 */
const spaceWriteQueues = new Map<string, Promise<unknown>>();

const serializeSpaceWrite = async <T>(spaceId: string, write: () => Promise<T>): Promise<T> => {
  const previous = spaceWriteQueues.get(spaceId) ?? Promise.resolve();
  const current = previous.then(write, write);
  const settled = current.then(
    () => undefined,
    () => undefined
  );
  spaceWriteQueues.set(spaceId, settled);
  try {
    return await current;
  } finally {
    if (spaceWriteQueues.get(spaceId) === settled) {
      spaceWriteQueues.delete(spaceId);
    }
  }
};

/**
 * `PUT`: creates the space's scheduler if it does not exist and otherwise replaces its whole
 * configuration, so every field the request omits takes its Security default. Both go through
 * alerting's rules client, which owns the scheduler task: it keeps an unchanged task's schedule,
 * refreshes the task's API key to the caller's, removes the task on disable and refuses to
 * enable over a task owned by a scheduler in another space.
 *
 * The read and the write are not atomic, so two concurrent requests are detected rather than
 * serialized: a create that finds the scheduler already created, or an update whose result does
 * not reflect the request, fails with a 409 instead of returning another caller's state.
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
}): Promise<GapAutoFillSchedulerResponse> =>
  serializeSpaceWrite(spaceId, async () => {
    const id = getGapAutoFillSchedulerId(spaceId);
    const existing = await findGapAutoFillScheduler({ rulesClient, spaceId });
    const attributes = buildGapAutoFillSchedulerAttributes(body);
    validateGapAutoFillSchedulerAttributes({ attributes, body });

    if (existing) {
      return updateExistingGapAutoFillScheduler({ rulesClient, spaceId, id, attributes, request });
    }
    try {
      return await rulesClient.createGapAutoFillScheduler({ id, ...attributes, request });
    } catch (err) {
      if (!isConflictError(err)) {
        throw err;
      }
      // Alerting checks the (rule type, consumer) pairs before it creates the saved object, so a
      // create overtaken by another node's create of this same scheduler fails as a pair conflict
      // too: look for the scheduler first, since that one can be managed here
      if (await findGapAutoFillScheduler({ rulesClient, spaceId })) {
        throw Boom.conflict(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
      }
      if (err.message.includes('(rule type, consumer) pairs')) {
        throw Boom.conflict(GAP_AUTO_FILL_SCHEDULER_RULE_TYPES_CONFLICT_MESSAGE);
      }
      if (err.message.includes('in another space')) {
        throw Boom.conflict(GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE);
      }
      throw err;
    }
  });

/**
 * `PATCH`: changes the fields the request sets on the space's existing scheduler and keeps the
 * rest, so `{ "enabled": false }` disables a customized scheduler without resetting it. Returns
 * `undefined` when the space has no scheduler. A body that sets nothing is rejected with a 400
 * rather than rewritten as a no-op, which would still rotate `updated_at` and the task's API key.
 */
export const patchGapAutoFillScheduler = async ({
  rulesClient,
  spaceId,
  request,
  body,
}: {
  rulesClient: RulesClient;
  spaceId: string;
  request: KibanaRequest;
  body: PatchGapAutoFillSchedulerRequestBody;
}): Promise<GapAutoFillSchedulerResponse | undefined> => {
  if (!setsAnyGapAutoFillSchedulerField(body)) {
    throw Boom.badRequest(GAP_AUTO_FILL_SCHEDULER_EMPTY_PATCH_MESSAGE);
  }
  return serializeSpaceWrite(spaceId, async () => {
    const existing = await findGapAutoFillScheduler({ rulesClient, spaceId });
    if (!existing) {
      return undefined;
    }
    const attributes = buildGapAutoFillSchedulerAttributes(body, existing);
    validateGapAutoFillSchedulerAttributes({ attributes, body, existing });
    return updateExistingGapAutoFillScheduler({
      rulesClient,
      spaceId,
      id: existing.id,
      attributes,
      request,
    });
  });
};

const setsAnyGapAutoFillSchedulerField = (body: PatchGapAutoFillSchedulerRequestBody): boolean =>
  body.enabled !== undefined ||
  body.schedule?.interval !== undefined ||
  body.gap_fill_range !== undefined ||
  body.max_backfills !== undefined ||
  body.num_retries !== undefined ||
  body.excluded_reasons !== undefined;

const updateExistingGapAutoFillScheduler = async ({
  rulesClient,
  spaceId,
  id,
  attributes,
  request,
}: {
  rulesClient: RulesClient;
  spaceId: string;
  id: string;
  attributes: SecurityGapAutoFillSchedulerAttributes;
  request: KibanaRequest;
}): Promise<GapAutoFillSchedulerResponse> => {
  let updated: GapAutoFillSchedulerResponse;
  try {
    updated = await rulesClient.updateGapAutoFillScheduler({ id, ...attributes, request });
  } catch (err) {
    if (isConflictError(err) && err.message.includes('in another space')) {
      throw Boom.conflict(GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE);
    }
    if (!isTaskUpdatedConcurrentlyError(err)) {
      throw err;
    }
    // The configuration was written but task manager refused to re-key the task because another
    // writer touched it at the same time, so the task may not match what is stored any more
    const stored = await findGapAutoFillScheduler({ rulesClient, spaceId });
    if (stored) {
      await reapplyStoredState({ rulesClient, stored, request });
    }
    throw Boom.conflict(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
  }
  if (!reflectsRequest(updated, attributes)) {
    // Alerting's update writes the configuration first and reconciles the task afterwards, so
    // the losing write can still have scheduled (or removed) the task after the winner settled
    // it: a scheduler stored as disabled with a live task would keep filling gaps. Re-apply the
    // winning state through alerting once so the task matches it, then report the conflict.
    await reapplyStoredState({ rulesClient, stored: updated, request });
    throw Boom.conflict(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
  }
  return updated;
};

const isTaskUpdatedConcurrentlyError = (err: unknown): boolean =>
  isConflictError(err) && err.message.includes('updated concurrently');

/**
 * Writes the stored scheduler back through alerting so its task is reconciled with it. A second
 * concurrent-task conflict means another writer is settling the same task and is ignored.
 */
const reapplyStoredState = async ({
  rulesClient,
  stored,
  request,
}: {
  rulesClient: RulesClient;
  stored: GapAutoFillSchedulerResponse;
  request: KibanaRequest;
}): Promise<void> => {
  try {
    await rulesClient.updateGapAutoFillScheduler({
      id: stored.id,
      name: stored.name,
      enabled: stored.enabled,
      schedule: { interval: stored.schedule.interval },
      gapFillRange: stored.gapFillRange,
      maxBackfills: stored.maxBackfills,
      numRetries: stored.numRetries,
      scope: stored.scope,
      ruleTypes: stored.ruleTypes,
      excludedReasons: stored.excludedReasons ?? DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS,
      request,
    });
  } catch (err) {
    if (!isTaskUpdatedConcurrentlyError(err)) {
      throw err;
    }
  }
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
}): Promise<GapAutoFillSchedulerResponse | undefined> =>
  serializeSpaceWrite(spaceId, async () => {
    const existing = await findGapAutoFillScheduler({ rulesClient, spaceId });
    if (!existing) {
      return undefined;
    }
    await rulesClient.deleteGapAutoFillScheduler({ id: existing.id });
    return existing;
  });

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
