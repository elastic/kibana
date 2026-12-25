/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { isEqual, omit } from 'lodash';
import type { SavedObject } from '@kbn/core/server';
import { isIntervalSchedule } from '@kbn/response-ops-scheduling-types';
import type { RuleChangeTracking } from '@kbn/alerting-types';
import { RuleChangeTrackingAction } from '@kbn/alerting-types';
import type { SanitizedRule, RawRule } from '../../../../types';
import {
  validateRuleTypeParams,
  authorizeRuleTypeParams,
  getRuleNotifyWhenType,
} from '../../../../lib';
import { validateAndAuthorizeSystemActions } from '../../../../lib/validate_authorize_system_actions';
import { WriteOperations, AlertingAuthorizationEntity } from '../../../../authorization';
import { parseDuration, getRuleCircuitBreakerErrorMessage } from '../../../../../common';
import { getMappedParams, API_KEY_ATTRIBUTES_TO_STRIP } from '../../../../rules_client/common';
import { retryIfConflicts } from '../../../../lib/retry_if_conflicts';
import { bulkMarkApiKeysForInvalidation } from '../../../../invalidate_pending_api_keys/bulk_mark_api_keys_for_invalidation';
import { ruleAuditEvent, RuleAuditAction } from '../../../../rules_client/common/audit_events';
import type {
  RulesClientContext,
  NormalizedAlertActionWithGeneratedValues,
} from '../../../../rules_client/types';
import {
  validateActions,
  extractReferences,
  addGeneratedActionValues,
  incrementRevision,
  createNewAPIKeySet,
  updateMetaAttributes,
  bulkMigrateLegacyActions,
  deleteLegacyActionsForRules,
  migrateLegacyLastRunOutcomeMsg,
  validateNewRuleKeyConnectorAccess,
} from '../../../../rules_client/lib';
import type { RuleParams } from '../../types';
import type { UpdateRuleData } from './types';
import { createRuleSo, getDecryptedRuleSo, getRuleSo } from '../../../../data/rule';

import type { ValidateScheduleLimitResult } from '../get_schedule_frequency';
import { validateScheduleLimit } from '../get_schedule_frequency';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import { updateRuleDataSchema } from './schemas';
import { transformRuleAttributesToRuleDomain, transformRuleDomainToRule } from '../../transforms';
import { ruleDomainSchema } from '../../schemas';
import { logRuleChanges } from '../common_utils/log_rule_changes';

type ShouldIncrementRevision = (params?: RuleParams) => boolean;

export interface UpdateRuleParams<Params extends RuleParams = never> {
  id: string;
  data: UpdateRuleData<Params>;
  allowMissingConnectorSecrets?: boolean;
  shouldIncrementRevision?: ShouldIncrementRevision;
  changeTracking?: RuleChangeTracking;
}

export async function updateRule<Params extends RuleParams = never>(
  context: RulesClientContext,
  updateParams: UpdateRuleParams<Params>
): Promise<SanitizedRule<Params>> {
  return await retryIfConflicts(
    context.logger,
    `rulesClient.update('${updateParams.id}')`,
    async () => await updateWithOCC<Params>(context, updateParams)
  );
}

async function updateWithOCC<Params extends RuleParams = never>(
  context: RulesClientContext,
  updateParams: UpdateRuleParams<Params>
  // TODO (http-versioning): This should be of type Rule, change this when all rule types are fixed
): Promise<SanitizedRule<Params>> {
  const {
    data: initialData,
    allowMissingConnectorSecrets,
    id,
    shouldIncrementRevision = () => true,
    changeTracking,
  } = updateParams;

  // Validate update rule data schema
  try {
    updateRuleDataSchema.validate(initialData);
  } catch (error) {
    throw Boom.badRequest(`Error validating update data - ${error.message}`);
  }

  let originalRuleSavedObject: SavedObject<RawRule>;

  try {
    originalRuleSavedObject = await getDecryptedRuleSo({
      id,
      encryptedSavedObjectsClient: context.encryptedSavedObjectsClient,
      savedObjectsGetOptions: {
        namespace: context.namespace,
      },
    });
  } catch (e) {
    // We'll skip invalidating the API key since we failed to load the decrypted saved object
    context.logger.error(
      `update(): Failed to load API key to invalidate on alert ${id}: ${e.message}`
    );
    // Still attempt to load the object using SOC
    originalRuleSavedObject = await getRuleSo({
      id,
      savedObjectsClient: context.unsecuredSavedObjectsClient,
    });
  }

  const { actions: genActions, systemActions: genSystemActions } = await addGeneratedActionValues(
    initialData.actions,
    initialData.systemActions,
    context
  );

  const data = {
    ...initialData,
    actions: genActions,
    systemActions: genSystemActions,
  };

  const {
    alertTypeId,
    consumer,
    enabled,
    schedule,
    name,
    apiKey,
    uiamApiKey,
    apiKeyCreatedByUser,
  } = originalRuleSavedObject.attributes;

  const prevInterval = isIntervalSchedule(schedule) ? schedule.interval : undefined;
  const updatedInterval = isIntervalSchedule(data.schedule) ? data.schedule.interval : undefined;

  let validationPayload: ValidateScheduleLimitResult = null;
  // TODO: rrule schedules are not counted towards the schedule limit yet, see
  // https://github.com/elastic/kibana-team/issues/2683
  if (enabled && updatedInterval != null && prevInterval !== updatedInterval) {
    validationPayload = await validateScheduleLimit({
      context,
      ...(prevInterval != null ? { prevInterval } : {}),
      updatedInterval,
    });
  }

  if (validationPayload) {
    throw Boom.badRequest(
      getRuleCircuitBreakerErrorMessage({
        name,
        interval: validationPayload.interval,
        intervalAvailable: validationPayload.intervalAvailable,
        action: 'update',
      })
    );
  }

  try {
    await context.authorization.ensureAuthorized({
      ruleTypeId: alertTypeId,
      consumer,
      operation: WriteOperations.Update,
      entity: AlertingAuthorizationEntity.Rule,
    });
  } catch (error) {
    context.auditLogger?.log(
      ruleAuditEvent({
        action: RuleAuditAction.UPDATE,
        savedObject: { type: RULE_SAVED_OBJECT_TYPE, id, name },
        error,
      })
    );
    throw error;
  }

  context.auditLogger?.log(
    ruleAuditEvent({
      action: RuleAuditAction.UPDATE,
      outcome: 'unknown',
      savedObject: { type: RULE_SAVED_OBJECT_TYPE, id, name },
    })
  );

  context.ruleTypeRegistry.ensureRuleTypeEnabled(originalRuleSavedObject.attributes.alertTypeId);
  const ruleType = context.ruleTypeRegistry.get(originalRuleSavedObject.attributes.alertTypeId);

  // Validate Rule types and actions
  const actionsClient = await context.getActionsClient();

  const validatedRuleTypeParams = validateRuleTypeParams(data.params, ruleType.validate.params);
  await authorizeRuleTypeParams(validatedRuleTypeParams, ruleType.authorize?.params, {
    request: context.request,
    previousParams: originalRuleSavedObject.attributes.params,
  });
  await validateActions(context, ruleType, data, allowMissingConnectorSecrets);
  await validateAndAuthorizeSystemActions({
    actionsClient,
    actionsAuthorization: context.actionsAuthorization,
    connectorAdapterRegistry: context.connectorAdapterRegistry,
    systemActions: data.systemActions,
    rule: { consumer: originalRuleSavedObject.attributes.consumer, producer: ruleType.producer },
  });

  // Throw error if schedule interval is less than the minimum and we are enforcing it.
  // The minimum does not apply to rrule schedules, which have no single interval.
  const intervalInMs = updatedInterval != null ? parseDuration(updatedInterval) : undefined;
  const isBelowMinimumInterval =
    intervalInMs != null && intervalInMs < context.minimumScheduleIntervalInMs;

  if (isBelowMinimumInterval && context.minimumScheduleInterval.enforce) {
    throw Boom.badRequest(
      `Error updating rule: the interval is less than the allowed minimum interval of ${context.minimumScheduleInterval.value}`
    );
  }

  const updateResult = await updateRuleAttributes<Params>({
    context,
    updateRuleData: data as UpdateRuleData<Params>,
    validatedRuleTypeParams: validatedRuleTypeParams as Params,
    originalRuleSavedObject,
    shouldIncrementRevision,
    isSystemAction: (connectorId: string) => actionsClient.isSystemAction(connectorId),
    changeTracking,
  });

  // Log warning if schedule interval is less than the minimum but we're not enforcing it
  if (isBelowMinimumInterval && !context.minimumScheduleInterval.enforce) {
    context.logger.warn(
      `Rule schedule interval (${updatedInterval}) for "${ruleType.id}" rule type with ID "${id}" is less than the minimum value (${context.minimumScheduleInterval.value}). Running rules at this interval may impact alerting performance. Set "xpack.alerting.rules.minimumScheduleInterval.enforce" to true to prevent such changes.`
    );
  }

  const apiKeysToInvalidate = [];
  if (apiKey && !apiKeyCreatedByUser) {
    apiKeysToInvalidate.push(apiKey);
  }
  if (uiamApiKey && !apiKeyCreatedByUser) {
    apiKeysToInvalidate.push(uiamApiKey);
  }

  await Promise.all([
    apiKeysToInvalidate.length > 0
      ? bulkMarkApiKeysForInvalidation(
          {
            apiKeys: apiKeysToInvalidate,
          },
          context.logger,
          context.unsecuredSavedObjectsClient
        )
      : null,
    (async () => {
      if (
        updateResult.scheduledTaskId &&
        updateResult.schedule &&
        !isEqual(schedule, updateResult.schedule)
      ) {
        try {
          const { tasks } = await context.taskManager.bulkUpdateSchedules(
            [updateResult.scheduledTaskId],
            updateResult.schedule
          );

          context.logger.debug(
            `Rule update has rescheduled the underlying task: ${updateResult.scheduledTaskId} to run at: ${tasks?.[0]?.runAt}`
          );
        } catch (err) {
          context.logger.error(
            `Rule update failed to run its underlying task. TaskManager bulkUpdateSchedules failed with Error: ${err.message}`
          );
        }
      }
    })(),
  ]);

  return updateResult;
}

async function updateRuleAttributes<Params extends RuleParams = never>({
  context,
  updateRuleData,
  validatedRuleTypeParams,
  originalRuleSavedObject,
  shouldIncrementRevision,
  isSystemAction,
  changeTracking,
}: {
  context: RulesClientContext;
  updateRuleData: UpdateRuleData<Params>;
  originalRuleSavedObject: SavedObject<RawRule>;
  validatedRuleTypeParams: Params;
  shouldIncrementRevision: (params?: Params) => boolean;
  isSystemAction: (connectorId: string) => boolean;
  changeTracking?: RuleChangeTracking;
  // TODO (http-versioning): This should be of type Rule, change this when all rule types are fixed
}): Promise<SanitizedRule<Params>> {
  const migratedRuleIds = await bulkMigrateLegacyActions({
    context,
    rules: [originalRuleSavedObject],
  });
  const originalRule = originalRuleSavedObject.attributes;

  const allActions = [...updateRuleData.actions, ...(updateRuleData.systemActions ?? [])];
  const artifacts = updateRuleData.artifacts ?? {};
  const ruleType = context.ruleTypeRegistry.get(originalRule.alertTypeId);

  // Extract saved object references for this rule
  const {
    references: extractedReferences,
    params: updatedParams,
    actions: actionsWithRefs,
    artifacts: artifactsWithRefs,
  } = await extractReferences(
    context,
    ruleType,
    allActions as NormalizedAlertActionWithGeneratedValues[],
    validatedRuleTypeParams,
    artifacts
  );

  // Increment revision if applicable field has changed
  const revision = shouldIncrementRevision(updatedParams as Params)
    ? incrementRevision<Params>({
        originalRule,
        updateRuleData,
        updatedParams,
      })
    : originalRule.revision;

  const username = await context.getUserName();
  const profileUid = await context.getProfileUid();
  const apiKeyAttributes = await createNewAPIKeySet(context, {
    id: ruleType.id,
    ruleName: updateRuleData.name,
    username,
    profileUid,
    shouldUpdateApiKey: originalRule.enabled,
    errorMessage: 'Error updating rule: could not create API key',
    apiKeyOwnership: { apiKeyCreatedByUser: originalRule.apiKeyCreatedByUser },
  });

  await validateNewRuleKeyConnectorAccess(context, {
    spaceId: context.spaceId,
    connectorIds: updateRuleData.actions.map(({ id }) => id),
    keySet: apiKeyAttributes,
  });

  const notifyWhen = getRuleNotifyWhenType(
    updateRuleData.notifyWhen ?? null,
    updateRuleData.throttle ?? null
  );

  const updatedRuleAttributes = updateMetaAttributes(context, {
    ...omit(originalRule, API_KEY_ATTRIBUTES_TO_STRIP),
    ...omit(updateRuleData, 'actions', 'systemActions', 'artifacts'),
    ...apiKeyAttributes,
    params: updatedParams as RawRule['params'],
    actions: actionsWithRefs,
    notifyWhen,
    revision,
    updatedBy: username,
    updatedByProfileUid: profileUid,
    updatedAt: new Date().toISOString(),
    artifacts: artifactsWithRefs,
    ...(originalRule.lastRun
      ? { lastRun: migrateLegacyLastRunOutcomeMsg(originalRule.lastRun) }
      : {}),
  });

  const mappedParams = getMappedParams(updatedParams);

  if (Object.keys(mappedParams).length) {
    updatedRuleAttributes.mapped_params = mappedParams;
  }

  let updatedRuleSavedObject: SavedObject<RawRule>;

  const { id, version } = originalRuleSavedObject;

  try {
    updatedRuleSavedObject = await createRuleSo({
      savedObjectsClient: context.unsecuredSavedObjectsClient,
      ruleAttributes: updatedRuleAttributes,
      savedObjectsCreateOptions: {
        id,
        version,
        overwrite: true,
        references: extractedReferences,
      },
    });

    // Legacy actions are deleted only once the rule carrying them is saved, so a conflict can be retried
    await deleteLegacyActionsForRules(context, migratedRuleIds);

    await logRuleChanges({
      ruleSOs: [updatedRuleSavedObject],
      encryptedFieldsMap: new Map([
        [
          id,
          {
            apiKey: updatedRuleAttributes.apiKey,
            uiamApiKey: updatedRuleAttributes.uiamApiKey ?? null,
          },
        ],
      ]),
      rulesClientContext: context,
      changesContext: {
        action: changeTracking?.action ?? RuleChangeTrackingAction.ruleUpdate,
        metadata: changeTracking?.metadata,
        refresh: changeTracking?.refresh,
      },
    });
  } catch (e) {
    const { apiKey, apiKeyCreatedByUser, uiamApiKey } = updatedRuleAttributes;

    const apiKeysToInvalidate = [];
    if (apiKey && !apiKeyCreatedByUser) {
      apiKeysToInvalidate.push(apiKey);
    }
    if (uiamApiKey && !apiKeyCreatedByUser) {
      apiKeysToInvalidate.push(uiamApiKey);
    }

    // Avoid unused API key
    await bulkMarkApiKeysForInvalidation(
      { apiKeys: apiKeysToInvalidate },
      context.logger,
      context.unsecuredSavedObjectsClient
    );

    throw e;
  }

  const ruleDomain = transformRuleAttributesToRuleDomain<Params>(
    updatedRuleSavedObject.attributes,
    {
      id: updatedRuleSavedObject.id,
      logger: context.logger,
      ruleType,
      references: updatedRuleSavedObject.references,
    },
    isSystemAction
  );

  // Try to validate created rule, but don't throw.
  try {
    ruleDomainSchema.validate(ruleDomain);
  } catch (e) {
    context.logger.warn(`Error validating updated rule domain object for id: ${id}, ${e}`);
  }

  // Convert domain rule to rule (Remove certain properties)
  const rule = transformRuleDomainToRule<Params>(ruleDomain);

  // TODO (http-versioning): Remove this cast, this enables us to move forward
  // without fixing all of other solution types
  return rule as SanitizedRule<Params>;
}
