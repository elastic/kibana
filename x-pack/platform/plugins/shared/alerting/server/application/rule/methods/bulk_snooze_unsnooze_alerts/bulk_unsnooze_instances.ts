/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { WriteOperations } from '../../../../authorization';
import { AlertAuditAction, alertAuditEvent } from '../../../../lib/alert_audit_events';
import { updateMeta } from '../../../../rules_client/lib';
import type { RulesClientContext } from '../../../../rules_client/types';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import { bulkSnoozeUnsnoozeRulesParamsSchema } from './schemas';
import type {
  BulkSnoozeUnsnoozeAlertError,
  BulkSnoozeUnsnoozeAlertsResult,
  BulkUnsnoozeAlertsParams,
} from './types';
import {
  authorizeBulkAlertRules,
  fetchRuleTargets,
  filterSupportedEnabledRules,
  normalizeRuleTargets,
  runBulkRuleUpdateWithConflictRetry,
} from './bulk_snooze_unsnooze_helpers';

export const bulkUnsnoozeAlertInstances = async (
  context: RulesClientContext,
  params: BulkUnsnoozeAlertsParams
): Promise<BulkSnoozeUnsnoozeAlertsResult> => {
  try {
    bulkSnoozeUnsnoozeRulesParamsSchema.validate(params);
  } catch (error) {
    throw Boom.badRequest(`Failed to validate params: ${error.message}`);
  }

  const normalizedTargets = normalizeRuleTargets(params.rules);
  if (normalizedTargets.length === 0) {
    return { succeeded: [], errors: [] };
  }

  const errors: BulkSnoozeUnsnoozeAlertError[] = [];

  const fetched = await fetchRuleTargets(context, normalizedTargets);
  errors.push(...fetched.errors);

  if (fetched.found.length === 0) {
    return { succeeded: [], errors };
  }

  const authResult = await authorizeBulkAlertRules({
    context,
    resolvedRules: fetched.found,
    operation: WriteOperations.unsnoozeAlert,
    auditAction: AlertAuditAction.UNSNOOZE,
    hasPriorErrors: errors.length > 0,
  });
  errors.push(...authResult.errors);

  const supportedResult = filterSupportedEnabledRules({
    context,
    resolvedRules: authResult.authorized,
    actionName: 'unsnooze',
    hasPriorErrors: errors.length > 0,
  });
  errors.push(...supportedResult.errors);

  if (supportedResult.supported.length === 0) {
    return { succeeded: [], errors };
  }

  const updatedBy = await context.getUserName();
  const updatedByProfileUid = await context.getProfileUid();

  const updateResult = await runBulkRuleUpdateWithConflictRetry({
    context,
    operationName: 'rulesClient.bulkUnsnoozeAlertInstances',
    initialRules: supportedResult.supported,
    buildRuleUpdate: ({ rule, target }, isFirstAttempt) => {
      if (isFirstAttempt) {
        const ruleSavedObject = {
          type: RULE_SAVED_OBJECT_TYPE,
          id: rule.id,
          name: rule.attributes.name,
        };
        for (const alertInstanceId of target.alertInstanceIds) {
          context.auditLogger?.log(
            alertAuditEvent({
              action: AlertAuditAction.UNSNOOZE,
              outcome: 'unknown',
              id: alertInstanceId,
              ruleSavedObject,
            })
          );
        }
      }

      const idsToRemove = new Set(target.alertInstanceIds);
      const existingSnoozed = rule.attributes.snoozedInstances ?? [];
      const snoozedInstances = existingSnoozed.filter(
        ({ instanceId }) => !idsToRemove.has(instanceId)
      );

      if (snoozedInstances.length === existingSnoozed.length) {
        return { kind: 'noop' };
      }

      return {
        kind: 'update',
        attributes: updateMeta(context, {
          snoozedInstances,
          updatedBy,
          updatedByProfileUid,
          updatedAt: new Date().toISOString(),
        }),
      };
    },
  });

  errors.push(...updateResult.errors);
  return { succeeded: updateResult.succeeded, errors };
};
