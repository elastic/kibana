/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import Boom from '@hapi/boom';
import { omit } from 'lodash';
import type { SavedObject } from '@kbn/core/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import { isIntervalSchedule } from '@kbn/response-ops-scheduling-types';
import type { RawRule, RuleTypeParams } from '../../../../types';
import { resetMonitoringLastRun, getNextRuleRun } from '../../../../lib';
import { WriteOperations, AlertingAuthorizationEntity } from '../../../../authorization';
import { retryIfConflicts } from '../../../../lib/retry_if_conflicts';
import { bulkMarkApiKeysForInvalidation } from '../../../../invalidate_pending_api_keys/bulk_mark_api_keys_for_invalidation';
import { ruleAuditEvent, RuleAuditAction } from '../../../../rules_client/common/audit_events';
import { API_KEY_ATTRIBUTES_TO_STRIP } from '../../../../rules_client/common';
import type { RulesClientContext } from '../../../../rules_client/types';
import {
  updateMeta,
  createNewAPIKeySet,
  scheduleTask,
  bulkMigrateLegacyActions,
  deleteLegacyActionsForRules,
  getReferencedConnectorIds,
  validateNewRuleKeyConnectorAccess,
  validateRuleKeyConnectorAccess,
} from '../../../../rules_client/lib';
import { authorizeRuleTypeParams } from '../../../../lib';
import { validateScheduleLimit } from '../get_schedule_frequency';
import { getRuleCircuitBreakerErrorMessage } from '../../../../../common';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import type { EnableRuleParams } from './types';
import { enableRuleParamsSchema } from './schemas';

export async function enableRule(
  context: RulesClientContext,
  { id }: EnableRuleParams
): Promise<void> {
  return await retryIfConflicts(
    context.logger,
    `rulesClient.enableRule('${id}')`,
    async () => await enableWithOCC(context, { id })
  );
}

async function enableWithOCC(context: RulesClientContext, params: EnableRuleParams) {
  let existingApiKey: string | null = null;
  let attributes: RawRule;
  let version: string | undefined;

  try {
    enableRuleParamsSchema.validate(params);
  } catch (error) {
    throw Boom.badRequest(`Error validating enable rule parameters - ${error.message}`);
  }

  const { id } = params;
  let alert: SavedObject<RawRule>;
  try {
    const decryptedAlert =
      await context.encryptedSavedObjectsClient.getDecryptedAsInternalUser<RawRule>(
        RULE_SAVED_OBJECT_TYPE,
        id,
        {
          namespace: context.namespace,
        }
      );
    existingApiKey = decryptedAlert.attributes.apiKey;
    attributes = decryptedAlert.attributes;
    version = decryptedAlert.version;
    alert = decryptedAlert;
  } catch (e) {
    context.logger.error(`enable(): Failed to load API key of alert ${id}: ${e.message}`);
    // Still attempt to load the attributes and version using SOC
    alert = await context.unsecuredSavedObjectsClient.get<RawRule>(RULE_SAVED_OBJECT_TYPE, id);
    attributes = alert.attributes;
    version = alert.version;
  }

  // TODO: rrule schedules are not counted towards the schedule limit yet, see
  // https://github.com/elastic/kibana-team/issues/2683
  const validationPayload = isIntervalSchedule(attributes.schedule)
    ? await validateScheduleLimit({
        context,
        updatedInterval: attributes.schedule.interval,
      })
    : null;

  if (validationPayload) {
    throw Boom.badRequest(
      getRuleCircuitBreakerErrorMessage({
        name: attributes.name,
        interval: validationPayload.interval,
        intervalAvailable: validationPayload.intervalAvailable,
        action: 'enable',
      })
    );
  }

  try {
    await context.authorization.ensureAuthorized({
      ruleTypeId: attributes.alertTypeId,
      consumer: attributes.consumer,
      operation: WriteOperations.Enable,
      entity: AlertingAuthorizationEntity.Rule,
    });

    if (attributes.actions.length) {
      await context.actionsAuthorization.ensureAuthorized({ operation: 'execute' });
    }
  } catch (error) {
    context.auditLogger?.log(
      ruleAuditEvent({
        action: RuleAuditAction.ENABLE,
        savedObject: { type: RULE_SAVED_OBJECT_TYPE, id, name: attributes.name },
        error,
      })
    );
    throw error;
  }

  const ruleType = context.ruleTypeRegistry.get(attributes.alertTypeId);

  // Re-authorize persisted params before activating them: they may have bypassed
  // the authorizer entirely (e.g. via Saved Objects import).
  await authorizeRuleTypeParams(attributes.params as RuleTypeParams, ruleType.authorize?.params, {
    request: context.request,
  });

  const { autoRecoverAlerts: isLifecycleAlert } = ruleType;
  const indices = context.getAlertIndicesAlias([ruleType.id], context.spaceId);

  if (isLifecycleAlert && context.alertsService) {
    try {
      await context.alertsService.clearAlertFlappingHistory({
        indices,
        ruleIds: [id],
      });
    } catch (error) {
      // Don't throw if we can't clear the flapping history for whatever reason
      context.logger.error(`Failure to clear flapping history from rule ${id} - ${error.message}`);
    }
  }

  context.auditLogger?.log(
    ruleAuditEvent({
      action: RuleAuditAction.ENABLE,
      outcome: 'unknown',
      savedObject: { type: RULE_SAVED_OBJECT_TYPE, id, name: attributes.name },
    })
  );

  context.ruleTypeRegistry.ensureRuleTypeEnabled(attributes.alertTypeId);

  if (attributes.enabled === false) {
    const migratedIds = await bulkMigrateLegacyActions({ context, rules: [alert] });

    const username = await context.getUserName();
    const profileUid = await context.getProfileUid();
    const now = new Date();
    const nowIso = now.toISOString();

    const apiKeyAttributes = !existingApiKey
      ? await createNewAPIKeySet(context, {
          id: attributes.alertTypeId,
          ruleName: attributes.name,
          username,
          profileUid,
          shouldUpdateApiKey: true,
          apiKeyOwnership: { apiKeyCreatedByUser: attributes.apiKeyCreatedByUser },
        })
      : ({} as Awaited<ReturnType<typeof createNewAPIKeySet>>);

    // A retained key is checked too, since connector access may have changed since it was created.
    const connectorIds = getReferencedConnectorIds(alert.references);
    if (existingApiKey) {
      await validateRuleKeyConnectorAccess(context, {
        spaceId: context.spaceId,
        connectorIds,
        apiKey: existingApiKey,
        uiamApiKey: attributes.uiamApiKey,
        uiamApiKeyExternal: attributes.uiamApiKeyExternal,
      });
    } else {
      await validateNewRuleKeyConnectorAccess(context, {
        spaceId: context.spaceId,
        connectorIds,
        keySet: apiKeyAttributes,
      });
    }

    const updateAttributes = updateMeta(context, {
      ...(existingApiKey ? attributes : omit(attributes, API_KEY_ATTRIBUTES_TO_STRIP)),
      ...apiKeyAttributes,
      ...(attributes.monitoring && {
        monitoring: resetMonitoringLastRun(attributes.monitoring),
      }),
      nextRun: getNextRuleRun({ schedule: attributes.schedule }),
      enabled: true,
      updatedBy: username,
      updatedByProfileUid: profileUid,
      updatedAt: nowIso,
      lastEnabledAt: nowIso,
      executionStatus: {
        status: 'pending',
        lastDuration: 0,
        lastExecutionDate: nowIso,
        error: null,
        warning: null,
      },
    });

    try {
      // Write the whole document instead of a partial update. A partial update merges attributes,
      // so the API key attributes stripped above would keep their stored values rather than being
      // removed, leaving a rule that runs on a new key while still holding the previous one. It
      // also mitigates AAD issues, since `actions` is not used for encrypting the API key in a
      // partial saved-object update.
      await context.unsecuredSavedObjectsClient.create<RawRule>(
        RULE_SAVED_OBJECT_TYPE,
        updateAttributes,
        {
          id,
          overwrite: true,
          version,
          references: alert.references,
        }
      );
    } catch (e) {
      // The rule never took ownership of the key set minted above, so nothing will ever present it
      // or clean it up. A version conflict here is retried by `retryIfConflicts`, which mints again
      // on every attempt, so leaving these behind leaks a key per attempt. Only keys this call
      // created can be invalidated: when the rule already had one, `apiKeyAttributes` is empty and
      // the stored key stays in use.
      const { apiKey, apiKeyCreatedByUser, uiamApiKey } = apiKeyAttributes;
      const apiKeysToInvalidate = [];

      if (apiKey && !apiKeyCreatedByUser) {
        apiKeysToInvalidate.push(apiKey);
      }
      if (uiamApiKey && !apiKeyCreatedByUser) {
        apiKeysToInvalidate.push(uiamApiKey);
      }

      if (apiKeysToInvalidate.length > 0) {
        await bulkMarkApiKeysForInvalidation(
          { apiKeys: apiKeysToInvalidate },
          context.logger,
          context.unsecuredSavedObjectsClient
        );
      }

      throw e;
    }

    // Legacy actions are deleted only once the rule carrying them is saved, so a conflict can be retried
    await deleteLegacyActionsForRules(context, migratedIds);

    // A rule with only a UIAM key, such as one created by a UIAM service account, gets a new key
    // set above, so the UIAM key it held is no longer used. The key may also be a stale one that
    // was already invalidated, and invalidating it again is harmless.
    if (!existingApiKey && attributes.uiamApiKey && !attributes.apiKeyCreatedByUser) {
      await bulkMarkApiKeysForInvalidation(
        { apiKeys: [attributes.uiamApiKey] },
        context.logger,
        context.unsecuredSavedObjectsClient
      );
    }
  }

  let scheduledTaskIdToCreate: string | null = null;
  if (attributes.scheduledTaskId) {
    // If scheduledTaskId defined in rule SO, make sure it exists
    try {
      const task = await context.taskManager.get(attributes.scheduledTaskId);

      // Check whether task status is unrecognized. If so, we want to delete
      // this task and create a fresh one
      if (task.status === TaskStatus.Unrecognized) {
        await context.taskManager.removeIfExists(attributes.scheduledTaskId);
        scheduledTaskIdToCreate = id;
      }
    } catch (err) {
      scheduledTaskIdToCreate = id;
    }
  } else {
    // If scheduledTaskId doesn't exist in rule SO, set it to rule ID
    scheduledTaskIdToCreate = id;
  }

  if (scheduledTaskIdToCreate) {
    // Schedule the task if it doesn't exist
    const scheduledTask = await scheduleTask(context, {
      id,
      consumer: attributes.consumer,
      ruleTypeId: attributes.alertTypeId,
      schedule: attributes.schedule,
      throwOnConflict: false,
    });
    await context.unsecuredSavedObjectsClient.update(RULE_SAVED_OBJECT_TYPE, id, {
      scheduledTaskId: scheduledTask.id,
    });
  } else {
    // Task exists so set enabled to true. An rrule with a fixed time waits for its next occurrence
    await context.taskManager.bulkEnable([attributes.scheduledTaskId!], true, {
      runRruleAtNextOccurrence: true,
    });
  }
}
