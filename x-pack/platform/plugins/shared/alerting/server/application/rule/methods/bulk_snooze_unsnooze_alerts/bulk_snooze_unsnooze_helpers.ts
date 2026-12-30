/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { SavedObject } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import { AlertConsumers } from '@kbn/rule-data-utils';
import type { BulkEnsureAuthorizedOpts, WriteOperations } from '../../../../authorization';
import { AlertingAuthorizationEntity } from '../../../../authorization';
import { bulkGetRulesSo, bulkUpdateRuleSo } from '../../../../data/rule';
import type { AlertAuditAction } from '../../../../lib/alert_audit_events';
import { alertAuditEvent } from '../../../../lib/alert_audit_events';
import { RuleTypeDisabledError } from '../../../../lib/errors/rule_type_disabled';
import {
  RetryForConflictsAttempts,
  RetryForConflictsDelay,
} from '../../../../lib/retry_if_conflicts';
import type { RulesClientContext } from '../../../../rules_client/types';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import { isDetectionEngineAADRuleType } from '../../../../saved_objects/migrations/utils';
import type { RawRule } from '../../../../saved_objects/schemas/raw_rule';
import type { BulkAlertRuleTarget, BulkSnoozeUnsnoozeAlertError } from './types';

export interface ResolvedRuleTarget {
  rule: SavedObject<RawRule>;
  target: BulkAlertRuleTarget;
}

export type RuleUpdateDecision =
  | { kind: 'update'; attributes: Partial<RawRule> }
  | { kind: 'noop' }
  | { kind: 'error'; error: BulkSnoozeUnsnoozeAlertError };

const getErrorStatusCode = (error: unknown, fallback = 500): number => {
  if (Boom.isBoom(error)) {
    return error.output.statusCode;
  }
  if (error instanceof RuleTypeDisabledError) {
    return error.reason === 'license_invalid' ? 403 : 400;
  }
  return fallback;
};

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const normalizeRuleTargets = (rules: BulkAlertRuleTarget[]): BulkAlertRuleTarget[] => {
  const byRuleId = new Map<string, Set<string>>();

  for (const { id, alertInstanceIds } of rules) {
    if (alertInstanceIds.length === 0) {
      continue;
    }
    const existing = byRuleId.get(id) ?? new Set<string>();
    for (const instanceId of alertInstanceIds) {
      existing.add(instanceId);
    }
    byRuleId.set(id, existing);
  }

  return [...byRuleId.entries()].map(([id, alertInstanceIds]) => ({
    id,
    alertInstanceIds: [...alertInstanceIds],
  }));
};

export const fetchRuleTargets = async (
  context: RulesClientContext,
  targets: BulkAlertRuleTarget[]
): Promise<{ found: ResolvedRuleTarget[]; errors: BulkSnoozeUnsnoozeAlertError[] }> => {
  const response = await bulkGetRulesSo({
    savedObjectsClient: context.unsecuredSavedObjectsClient,
    ids: targets.map(({ id }) => id),
  });

  const savedById = new Map(response.saved_objects.map((so) => [so.id, so]));
  const found: ResolvedRuleTarget[] = [];
  const errors: BulkSnoozeUnsnoozeAlertError[] = [];

  for (const target of targets) {
    const saved = savedById.get(target.id);
    if (!saved) {
      errors.push({
        ruleId: target.id,
        message: `Rule with id "${target.id}" not found`,
        statusCode: 404,
      });
      continue;
    }
    if (isSavedObjectErrorResult(saved)) {
      errors.push({
        ruleId: target.id,
        message: saved.error.message,
        statusCode: saved.error.statusCode,
      });
      continue;
    }
    found.push({ rule: saved, target });
  }

  return { found, errors };
};

const logAlertAuditFailure = (
  context: RulesClientContext,
  action: AlertAuditAction,
  { rule, target }: ResolvedRuleTarget,
  error: Error
): void => {
  const ruleSavedObject = {
    type: RULE_SAVED_OBJECT_TYPE,
    id: rule.id,
    name: rule.attributes.name,
  };
  for (const alertInstanceId of target.alertInstanceIds) {
    context.auditLogger?.log(
      alertAuditEvent({
        action,
        id: alertInstanceId,
        ruleSavedObject,
        error,
      })
    );
  }
};

export const authorizeBulkAlertRules = async ({
  context,
  resolvedRules,
  operation,
  auditAction,
  hasPriorErrors = false,
}: {
  context: RulesClientContext;
  resolvedRules: ResolvedRuleTarget[];
  operation: WriteOperations.snoozeAlert | WriteOperations.unsnoozeAlert;
  auditAction: AlertAuditAction.SNOOZE | AlertAuditAction.UNSNOOZE;
  hasPriorErrors?: boolean;
}): Promise<{ authorized: ResolvedRuleTarget[]; errors: BulkSnoozeUnsnoozeAlertError[] }> => {
  if (resolvedRules.length === 0) {
    return { authorized: [], errors: [] };
  }

  const pairMap = new Map<string, { ruleTypeId: string; consumer: string }>();
  for (const { rule } of resolvedRules) {
    const key = `${rule.attributes.alertTypeId}\0${rule.attributes.consumer}`;
    if (!pairMap.has(key)) {
      pairMap.set(key, {
        ruleTypeId: rule.attributes.alertTypeId,
        consumer: rule.attributes.consumer,
      });
    }
  }

  const ruleTypeIdConsumersPairs: BulkEnsureAuthorizedOpts['ruleTypeIdConsumersPairs'] = [
    ...pairMap.values(),
  ].map(({ ruleTypeId, consumer }) => ({
    ruleTypeId,
    consumers: [consumer],
  }));

  try {
    await context.authorization.bulkEnsureAuthorized({
      ruleTypeIdConsumersPairs,
      operation,
      entity: AlertingAuthorizationEntity.Rule,
    });
    return { authorized: resolvedRules, errors: [] };
  } catch (bulkError) {
    if (pairMap.size === 1) {
      const error = bulkError instanceof Error ? bulkError : new Error(String(bulkError));
      const errors: BulkSnoozeUnsnoozeAlertError[] = [];
      for (const item of resolvedRules) {
        logAlertAuditFailure(context, auditAction, item, error);
        errors.push({
          ruleId: item.rule.id,
          message: error.message,
          statusCode: getErrorStatusCode(error, 403),
        });
      }
      if (!hasPriorErrors) {
        throw bulkError;
      }
      return { authorized: [], errors };
    }

    const pairErrors = new Map<string, Error>();
    await Promise.all(
      [...pairMap.entries()].map(async ([key, { ruleTypeId, consumer }]) => {
        try {
          await context.authorization.ensureAuthorized({
            ruleTypeId,
            consumer,
            operation,
            entity: AlertingAuthorizationEntity.Rule,
          });
        } catch (err) {
          pairErrors.set(key, err instanceof Error ? err : new Error(String(err)));
        }
      })
    );

    const authorized: ResolvedRuleTarget[] = [];
    const errors: BulkSnoozeUnsnoozeAlertError[] = [];

    for (const item of resolvedRules) {
      const key = `${item.rule.attributes.alertTypeId}\0${item.rule.attributes.consumer}`;
      const authError = pairErrors.get(key);
      if (!authError) {
        authorized.push(item);
        continue;
      }
      logAlertAuditFailure(context, auditAction, item, authError);
      errors.push({
        ruleId: item.rule.id,
        message: authError.message,
        statusCode: getErrorStatusCode(authError, 403),
      });
    }

    if (authorized.length === 0 && !hasPriorErrors) {
      throw bulkError;
    }

    return { authorized, errors };
  }
};

export const filterSupportedEnabledRules = ({
  context,
  resolvedRules,
  actionName,
  hasPriorErrors = false,
}: {
  context: RulesClientContext;
  resolvedRules: ResolvedRuleTarget[];
  actionName: 'snooze' | 'unsnooze';
  hasPriorErrors?: boolean;
}): { supported: ResolvedRuleTarget[]; errors: BulkSnoozeUnsnoozeAlertError[] } => {
  const supported: ResolvedRuleTarget[] = [];
  const errors: BulkSnoozeUnsnoozeAlertError[] = [];
  let firstDisabledError: RuleTypeDisabledError | undefined;
  let disabledCount = 0;

  for (const item of resolvedRules) {
    const { rule } = item;
    try {
      context.ruleTypeRegistry.ensureRuleTypeEnabled(rule.attributes.alertTypeId);
    } catch (error) {
      if (error instanceof RuleTypeDisabledError) {
        firstDisabledError ??= error;
        disabledCount++;
      }
      errors.push({
        ruleId: rule.id,
        message: getErrorMessage(error),
        statusCode: getErrorStatusCode(error, 400),
      });
      continue;
    }

    if (isDetectionEngineAADRuleType(rule) || rule.attributes.consumer === AlertConsumers.SIEM) {
      errors.push({
        ruleId: rule.id,
        message: `Per-alert ${actionName} is not supported for rule type "${rule.attributes.alertTypeId}"`,
        statusCode: 400,
      });
      continue;
    }

    supported.push(item);
  }

  if (
    !hasPriorErrors &&
    supported.length === 0 &&
    disabledCount === resolvedRules.length &&
    firstDisabledError
  ) {
    throw firstDisabledError;
  }

  return { supported, errors };
};

const waitBeforeNextRetry = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, RetryForConflictsDelay));
};

export const runBulkRuleUpdateWithConflictRetry = async ({
  context,
  operationName,
  initialRules,
  buildRuleUpdate,
}: {
  context: RulesClientContext;
  operationName: string;
  initialRules: ResolvedRuleTarget[];
  buildRuleUpdate: (item: ResolvedRuleTarget, isFirstAttempt: boolean) => RuleUpdateDecision;
}): Promise<{ succeeded: BulkAlertRuleTarget[]; errors: BulkSnoozeUnsnoozeAlertError[] }> => {
  const succeeded: BulkAlertRuleTarget[] = [];
  const errors: BulkSnoozeUnsnoozeAlertError[] = [];

  let currentRules = initialRules;

  for (
    let attempt = 0;
    attempt <= RetryForConflictsAttempts && currentRules.length > 0;
    attempt++
  ) {
    const isFirstAttempt = attempt === 0;
    const rulesToUpdate: Array<{ id: string; attributes: Partial<RawRule>; version?: string }> = [];
    const updatingTargetsById = new Map<string, BulkAlertRuleTarget>();

    for (const item of currentRules) {
      const decision = buildRuleUpdate(item, isFirstAttempt);
      if (decision.kind === 'error') {
        errors.push(decision.error);
      } else if (decision.kind === 'noop') {
        succeeded.push(item.target);
      } else {
        rulesToUpdate.push({
          id: item.rule.id,
          attributes: decision.attributes,
          version: item.rule.version,
        });
        updatingTargetsById.set(item.rule.id, item.target);
      }
    }

    if (rulesToUpdate.length === 0) {
      break;
    }

    const bulkUpdateRes = await bulkUpdateRuleSo({
      savedObjectsClient: context.unsecuredSavedObjectsClient,
      rules: rulesToUpdate,
    });

    const conflictedTargets: BulkAlertRuleTarget[] = [];
    const conflictMessages = new Map<string, string>();
    const resultsById = new Map(bulkUpdateRes.saved_objects.map((so) => [so.id, so]));

    for (const [ruleId, target] of updatingTargetsById.entries()) {
      const result = resultsById.get(ruleId);
      if (!result) {
        errors.push({
          ruleId,
          message: `Failed to update rule "${ruleId}"`,
          statusCode: 500,
        });
        continue;
      }

      if (!isSavedObjectErrorResult(result)) {
        succeeded.push(target);
        continue;
      }

      if (result.error.statusCode === 409) {
        conflictedTargets.push(target);
        conflictMessages.set(ruleId, result.error.message);
      } else {
        errors.push({
          ruleId,
          message: result.error.message,
          statusCode: result.error.statusCode,
        });
      }
    }

    if (conflictedTargets.length === 0) {
      break;
    }

    if (attempt >= RetryForConflictsAttempts) {
      context.logger.warn(
        `${operationName} conflict, exceeded retries for ${conflictedTargets.length} rule(s)`
      );
      for (const target of conflictedTargets) {
        errors.push({
          ruleId: target.id,
          message: conflictMessages.get(target.id) ?? 'Version conflict updating rule',
          statusCode: 409,
        });
      }
      break;
    }

    context.logger.debug(
      `${operationName} conflict on ${conflictedTargets.length} rule(s), retrying ...`
    );
    await waitBeforeNextRetry();

    const refetched = await fetchRuleTargets(context, conflictedTargets);
    errors.push(...refetched.errors);
    currentRules = refetched.found;
  }

  return { succeeded, errors };
};
