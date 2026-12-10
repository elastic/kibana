/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KueryNode } from '@kbn/es-query';
import { nodeBuilder } from '@kbn/es-query';
import type { SavedObjectsFindResult } from '@kbn/core/server';
import type { Gap } from '../../../../lib/rule_gaps/gap';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import { findRulesSo } from '../../../../data/rule';
import { alertingAuthorizationFilterOpts } from '../../../../rules_client/common/constants';
import { convertRuleIdsToKueryNode } from '../../../../lib';
import type { RuleBulkOperationAggregation, RulesClientContext } from '../../../../rules_client';
import { AlertingAuthorizationEntity, WriteOperations } from '../../../../authorization';
import { ruleAuditEvent, RuleAuditAction } from '../../../../rules_client/common/audit_events';
import type {
  ScheduleBackfillParam,
  ScheduleBackfillParams,
  ScheduleBackfillResults,
} from './types';
import { scheduleBackfillParamsSchema } from './schemas';
import { transformRuleAttributesToRuleDomain } from '../../../rule/transforms';
import type { RawRule } from '../../../../types';
import { getBackfillActions, getBackfillRuleError } from '../../../../backfill_client/lib';

export async function scheduleBackfill(
  context: RulesClientContext,
  params: ScheduleBackfillParams,
  gaps?: Gap[]
): Promise<ScheduleBackfillResults> {
  try {
    scheduleBackfillParamsSchema.validate(params);
  } catch (error) {
    throw Boom.badRequest(
      `Error validating backfill schedule parameters "${JSON.stringify(params)}" - ${error.message}`
    );
  }

  // Get rule SO IDs
  const ruleIds = params.map((param: ScheduleBackfillParam) => param.ruleId);
  const kueryNodeFilter = convertRuleIdsToKueryNode(ruleIds);

  let authorizationTuple;
  try {
    authorizationTuple = await context.authorization.getFindAuthorizationFilter({
      authorizationEntity: AlertingAuthorizationEntity.Rule,
      filterOpts: alertingAuthorizationFilterOpts,
    });
  } catch (error) {
    context.auditLogger?.log(
      ruleAuditEvent({
        action: RuleAuditAction.SCHEDULE_BACKFILL,
        error,
      })
    );
    throw error;
  }
  const { filter: authorizationFilter } = authorizationTuple;
  const kueryNodeFilterWithAuth =
    authorizationFilter && kueryNodeFilter
      ? nodeBuilder.and([kueryNodeFilter, authorizationFilter as KueryNode])
      : kueryNodeFilter;

  const { aggregations } = await findRulesSo<RuleBulkOperationAggregation>({
    savedObjectsClient: context.unsecuredSavedObjectsClient,
    savedObjectsFindOptions: {
      filter: kueryNodeFilterWithAuth,
      page: 1,
      perPage: 0,
      ...(context.namespace ? { namespaces: [context.namespace] } : undefined),
      aggs: {
        alertTypeId: {
          multi_terms: {
            terms: [
              { field: 'alert.attributes.alertTypeId' },
              { field: 'alert.attributes.consumer' },
            ],
          },
        },
      },
    },
  });

  const buckets = aggregations?.alertTypeId?.buckets;
  if (buckets === undefined || !buckets.length) {
    throw Boom.badRequest(`No rules matching ids ${ruleIds} found to schedule backfill`);
  }

  const ruleTypeIdConsumersPairs = buckets.map(({ key: [ruleTypeId, consumer] }) => ({
    ruleTypeId,
    consumers: [consumer],
  }));

  const uniqueRuleTypeIds = [...new Set(ruleTypeIdConsumersPairs.map((p) => p.ruleTypeId))];
  for (const ruleTypeId of uniqueRuleTypeIds) {
    context.ruleTypeRegistry.ensureRuleTypeEnabled(ruleTypeId);
  }

  try {
    await context.authorization.bulkEnsureAuthorized({
      ruleTypeIdConsumersPairs,
      operation: WriteOperations.ScheduleBackfill,
      entity: AlertingAuthorizationEntity.Rule,
    });
  } catch (error) {
    context.auditLogger?.log(
      ruleAuditEvent({
        action: RuleAuditAction.SCHEDULE_BACKFILL,
        error,
      })
    );
    throw error;
  }

  const rulesFinder =
    await context.encryptedSavedObjectsClient.createPointInTimeFinderDecryptedAsInternalUser<RawRule>(
      {
        filter: kueryNodeFilterWithAuth,
        type: RULE_SAVED_OBJECT_TYPE,
        perPage: 100,
        ...(context.namespace ? { namespaces: [context.namespace] } : undefined),
      }
    );

  let rulesToSchedule: Array<SavedObjectsFindResult<RawRule>> = [];
  for await (const response of rulesFinder.find()) {
    for (const rule of response.saved_objects) {
      context.auditLogger?.log(
        ruleAuditEvent({
          action: RuleAuditAction.SCHEDULE_BACKFILL,
          savedObject: {
            type: RULE_SAVED_OBJECT_TYPE,
            id: rule.id,
            name: rule.attributes.name,
          },
        })
      );
    }

    rulesToSchedule = [...response.saved_objects];
  }

  const actionsClient = await context.getActionsClient();
  const rules = rulesToSchedule.map(({ id, attributes, references }) => {
    const ruleType = context.ruleTypeRegistry.get(attributes.alertTypeId!);
    return transformRuleAttributesToRuleDomain(
      attributes,
      {
        id,
        logger: context.logger,
        ruleType,
        references,
      },
      (connectorId: string) => actionsClient.isSystemAction(connectorId)
    );
  });

  // if any rule being scheduled has actions that the backfill will run,
  // the caller must hold the connector-execute privilege on their own credentials.
  // Without this, a low-privileged user with only "Manual rule run" sub-feature could
  // trigger another user's connectors under that owner's stored API key.
  // Check every param rather than unique ruleIds: bulkQueue schedules each param independently,
  // so duplicate ruleIds with mixed runActions values must not skip the check.
  // Rules that bulkQueue rejects never run actions, so they don't require the privilege.
  const ruleIdsWithBackfillActions = new Set(
    rules
      .filter(
        (rule) =>
          !getBackfillRuleError({ rule, ruleTypeRegistry: context.ruleTypeRegistry }) &&
          getBackfillActions(rule).actions.length > 0
      )
      .map(({ id }) => id)
  );
  const anyRuleHasActionsToRun = params.some(
    ({ ruleId, runActions }) => runActions !== false && ruleIdsWithBackfillActions.has(ruleId)
  );

  if (anyRuleHasActionsToRun) {
    try {
      await context.actionsAuthorization.ensureAuthorized({ operation: 'execute' });
    } catch (error) {
      context.auditLogger?.log(
        ruleAuditEvent({
          action: RuleAuditAction.SCHEDULE_BACKFILL,
          error,
        })
      );
      throw error;
    }
  }

  return await context.backfillClient.bulkQueue({
    actionsClient,
    auditLogger: context.auditLogger,
    params,
    rules,
    gaps,
    ruleTypeRegistry: context.ruleTypeRegistry,
    spaceId: context.spaceId,
    namespace: context.namespace,
    unsecuredSavedObjectsClient: context.unsecuredSavedObjectsClient,
    eventLogClient: await context.getEventLogClient(),
    internalSavedObjectsRepository: context.internalSavedObjectsRepository,
    eventLogger: context.eventLogger,
  });
}
