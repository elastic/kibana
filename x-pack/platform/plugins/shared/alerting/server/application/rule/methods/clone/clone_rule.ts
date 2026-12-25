/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Semver from 'semver';
import { omit } from 'lodash';
import Boom from '@hapi/boom';
import { AlertConsumers } from '@kbn/rule-data-utils';
import type { SavedObject } from '@kbn/core/server';
import { SavedObjectsUtils } from '@kbn/core/server';
import { withSpan } from '@kbn/apm-utils';
import { isIntervalSchedule } from '@kbn/response-ops-scheduling-types';
import type { SanitizedRule, RawRule } from '../../../../types';
import { getDefaultMonitoring } from '../../../../lib';
import { WriteOperations, AlertingAuthorizationEntity } from '../../../../authorization';
import { getRuleCircuitBreakerErrorMessage } from '../../../../../common';
import { ruleAuditEvent, RuleAuditAction } from '../../../../rules_client/common/audit_events';
import { getRuleExecutionStatusPendingAttributes } from '../../../../lib/rule_execution_status';
import { isDetectionEngineAADRuleType } from '../../../../saved_objects/migrations/utils';
import {
  createNewAPIKeySet,
  createRuleSavedObject,
  getReferencedConnectorIds,
  validateNewRuleKeyConnectorAccess,
} from '../../../../rules_client/lib';
import { API_KEY_ATTRIBUTES_TO_STRIP } from '../../../../rules_client/common';
import type { RulesClientContext } from '../../../../rules_client/types';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import type { CloneRuleParams } from './types';
import type { RuleDomain, RuleParams } from '../../types';
import { getDecryptedRuleSo, getRuleSo } from '../../../../data/rule';
import { transformRuleAttributesToRuleDomain, transformRuleDomainToRule } from '../../transforms';
import { ruleDomainSchema } from '../../schemas';
import { cloneRuleParamsSchema } from './schemas';
import type { ValidateScheduleLimitResult } from '../get_schedule_frequency';
import { validateScheduleLimit } from '../get_schedule_frequency';

export async function cloneRule<Params extends RuleParams = never>(
  context: RulesClientContext,
  params: CloneRuleParams
): Promise<SanitizedRule<Params>> {
  const { id, newId } = params;

  try {
    cloneRuleParamsSchema.validate(params);
  } catch (error) {
    throw Boom.badRequest(`Error validating clone data - ${error.message}`);
  }

  let ruleSavedObject: SavedObject<RawRule>;

  try {
    ruleSavedObject = await withSpan(
      { name: 'encryptedSavedObjectsClient.getDecryptedAsInternalUser', type: 'rules' },
      () => {
        return getDecryptedRuleSo({
          id,
          encryptedSavedObjectsClient: context.encryptedSavedObjectsClient,
          savedObjectsGetOptions: {
            namespace: context.namespace,
          },
        });
      }
    );
  } catch (e) {
    // We'll skip invalidating the API key since we failed to load the decrypted saved object
    context.logger.error(
      `update(): Failed to load API key to invalidate on alert ${id}: ${e.message}`
    );
    // Still attempt to load the object using SOC
    ruleSavedObject = await withSpan(
      { name: 'unsecuredSavedObjectsClient.get', type: 'rules' },
      () => {
        return getRuleSo({
          id,
          savedObjectsClient: context.unsecuredSavedObjectsClient,
        });
      }
    );
  }

  let validationPayload: ValidateScheduleLimitResult = null;
  // TODO: rrule schedules are not counted towards the schedule limit yet, see
  // https://github.com/elastic/kibana-team/issues/2683
  if (ruleSavedObject.attributes.enabled) {
    validationPayload = await validateScheduleLimit({
      context,
      updatedInterval: isIntervalSchedule(ruleSavedObject.attributes.schedule)
        ? ruleSavedObject.attributes.schedule.interval
        : [],
    });
  }
  if (validationPayload) {
    throw Boom.badRequest(
      getRuleCircuitBreakerErrorMessage({
        name: ruleSavedObject.attributes.name,
        interval: validationPayload.interval,
        intervalAvailable: validationPayload.intervalAvailable,
        action: 'clone',
      })
    );
  }

  /*
   * As the time of the creation of this PR, security solution already have a clone/duplicate API
   * with some specific business logic so to avoid weird bugs, I prefer to exclude them from this
   * functionality until we resolve our difference
   */
  if (
    isDetectionEngineAADRuleType(ruleSavedObject) ||
    ruleSavedObject.attributes.consumer === AlertConsumers.SIEM
  ) {
    throw Boom.badRequest(
      'The clone functionality is not enable for rule who belongs to security solution'
    );
  }
  const ruleName =
    ruleSavedObject.attributes.name.indexOf('[Clone]') > 0
      ? ruleSavedObject.attributes.name
      : `${ruleSavedObject.attributes.name} [Clone]`;
  const ruleId = newId ?? SavedObjectsUtils.generateId();
  try {
    await withSpan({ name: 'authorization.ensureAuthorized', type: 'rules' }, () =>
      context.authorization.ensureAuthorized({
        ruleTypeId: ruleSavedObject.attributes.alertTypeId,
        consumer: ruleSavedObject.attributes.consumer,
        operation: WriteOperations.Create,
        entity: AlertingAuthorizationEntity.Rule,
      })
    );
  } catch (error) {
    context.auditLogger?.log(
      ruleAuditEvent({
        action: RuleAuditAction.CREATE,
        savedObject: { type: RULE_SAVED_OBJECT_TYPE, id, name: ruleName },
        error,
      })
    );
    throw error;
  }

  context.ruleTypeRegistry.ensureRuleTypeEnabled(ruleSavedObject.attributes.alertTypeId);
  // Throws an error if alert type isn't registered
  const ruleType = context.ruleTypeRegistry.get(ruleSavedObject.attributes.alertTypeId);
  const username = await context.getUserName();
  const profileUid = await context.getProfileUid();
  const createTime = Date.now();
  const lastRunTimestamp = new Date();
  const legacyId = Semver.lt(context.kibanaVersion, '8.0.0') ? id : null;
  const apiKeyAttributes = await createNewAPIKeySet(context, {
    id: ruleType.id,
    ruleName,
    username,
    profileUid,
    shouldUpdateApiKey: ruleSavedObject.attributes.enabled,
    errorMessage: 'Error creating rule: could not create API key',
    apiKeyOwnership: { apiKeyCreatedByUser: ruleSavedObject.attributes.apiKeyCreatedByUser },
  });

  await validateNewRuleKeyConnectorAccess(context, {
    spaceId: context.spaceId,
    connectorIds: getReferencedConnectorIds(ruleSavedObject.references),
    keySet: apiKeyAttributes,
  });

  // remove API key attributes from rule SO
  const sourceAttributes = omit(ruleSavedObject.attributes, API_KEY_ATTRIBUTES_TO_STRIP);

  const ruleAttributes: RawRule = {
    ...sourceAttributes,
    name: ruleName,
    ...apiKeyAttributes,
    legacyId,
    createdBy: username,
    updatedBy: username,
    createdByProfileUid: profileUid,
    updatedByProfileUid: profileUid,
    createdAt: new Date(createTime).toISOString(),
    updatedAt: new Date(createTime).toISOString(),
    snoozeSchedule: [],
    muteAll: false,
    mutedInstanceIds: [],
    executionStatus: getRuleExecutionStatusPendingAttributes(lastRunTimestamp.toISOString()),
    monitoring: getDefaultMonitoring(lastRunTimestamp.toISOString()),
    revision: 0,
    scheduledTaskId: null,
    running: false,
  };

  context.auditLogger?.log(
    ruleAuditEvent({
      action: RuleAuditAction.CREATE,
      outcome: 'unknown',
      savedObject: { type: RULE_SAVED_OBJECT_TYPE, id, name: ruleName },
    })
  );

  const clonedRuleAttributes = await withSpan(
    { name: 'createRuleSavedObject', type: 'rules' },
    () =>
      createRuleSavedObject(context, {
        rawRule: ruleAttributes,
        references: ruleSavedObject.references,
        ruleId,
        returnRuleAttributes: true,
      })
  );

  // Convert ES RawRule back to domain rule object
  const ruleDomain: RuleDomain<Params> = transformRuleAttributesToRuleDomain<Params>(
    clonedRuleAttributes.attributes,
    {
      id: clonedRuleAttributes.id,
      logger: context.logger,
      ruleType: context.ruleTypeRegistry.get(clonedRuleAttributes.attributes.alertTypeId),
      references: clonedRuleAttributes.references,
    },
    (connectorId: string) => context.isSystemAction(connectorId)
  );

  // Try to validate created rule, but don't throw.
  try {
    ruleDomainSchema.validate(ruleDomain);
  } catch (e) {
    context.logger.warn(`Error validating clone rule domain object for id: ${id}, ${e}`);
  }

  // Convert domain rule to rule (Remove certain properties)
  const rule = transformRuleDomainToRule<Params>(ruleDomain);

  // TODO (http-versioning): Remove this cast, this enables us to move forward
  // without fixing all of other solution types
  return rule as SanitizedRule<Params>;
}
