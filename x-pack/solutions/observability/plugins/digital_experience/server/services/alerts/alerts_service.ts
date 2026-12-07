/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound, serverUnavailable } from '@hapi/boom';
import type { AlertingServerStart, RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import { getBreachEsqlQuery, type RuleResponse } from '@kbn/alerting-v2-schemas';
import type { KibanaRequest } from '@kbn/core/server';
import {
  alertServiceNameFromRule,
  alertTemplateIdFromTags,
  buildAlertRuleData,
  isDigitalExperienceRule,
} from '../../../common/alert_templates';
import {
  DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
  DIGITAL_EXPERIENCE_ALERT_TAG,
  type AlertRuleSummary,
  type AlertRulesListResponse,
  type AlertRulesStatusResponse,
  type CreateAlertRuleInput,
  type DeleteAlertRuleResponse,
} from '../../../common/types/alerts';

const LIST_PAGE_SIZE = 100;
const MAX_LIST_PAGES = 10;
const DIGITAL_EXPERIENCE_RULES_FILTER = `metadata.tags: "${DIGITAL_EXPERIENCE_ALERT_TAG}"`;
const UNAVAILABLE_REASON = 'Universal Alerting is not available.';

/** Universal Alerting dependencies resolved lazily after plugins start. */
export interface AlertsServices {
  alertingVTwo: AlertingServerStart | undefined;
}

const getRulesClient = async (
  services: AlertsServices,
  request: KibanaRequest
): Promise<RulesClientApi> => {
  if (!services.alertingVTwo) {
    throw serverUnavailable(UNAVAILABLE_REASON);
  }
  return services.alertingVTwo.getRulesClientWithRequest(request, {
    app: DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
  });
};

const toAlertRuleSummary = (rule: RuleResponse): AlertRuleSummary => ({
  id: rule.id,
  name: rule.metadata.name,
  description: rule.metadata.description ?? '',
  enabled: rule.enabled,
  templateId: alertTemplateIdFromTags(rule.metadata.tags),
  serviceName: alertServiceNameFromRule(rule),
  tags: rule.metadata.tags ?? [],
  routingTags: rule.metadata.routing_tags ?? [],
  every: rule.schedule.every,
  lookback: rule.schedule.lookback,
  groupingFields: rule.grouping?.fields ?? [],
  query: getBreachEsqlQuery(rule.query),
  createdAt: rule.created_at,
  updatedAt: rule.updated_at,
});

const assertDigitalExperienceRule = async (
  client: RulesClientApi,
  id: string
): Promise<RuleResponse> => {
  const rule = await client.getRule({ id });
  if (!isDigitalExperienceRule(rule)) {
    throw notFound('Digital Experience alert rule not found.');
  }
  return rule;
};

/** Reports whether Universal Alerting is available for Digital Experience alert rules. */
export const getAlertRulesStatus = (services: AlertsServices): AlertRulesStatusResponse => ({
  available: services.alertingVTwo !== undefined,
});

/** Lists Digital Experience Universal Alerting rules, optionally scoped to one application. */
export const listAlertRules = async ({
  services,
  request,
  serviceName,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  serviceName?: string;
}): Promise<AlertRulesListResponse> => {
  if (!services.alertingVTwo) {
    return { available: false, rules: [] };
  }

  const client = await getRulesClient(services, request);
  const collected: RuleResponse[] = [];

  for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
    const response = await client.findRules({
      filter: DIGITAL_EXPERIENCE_RULES_FILTER,
      page,
      perPage: LIST_PAGE_SIZE,
      sortField: 'name',
      sortOrder: 'asc',
    });
    collected.push(...response.items);
    if (response.items.length < LIST_PAGE_SIZE || collected.length >= response.total) {
      break;
    }
  }

  const rules = collected
    .filter((rule) => {
      if (!isDigitalExperienceRule(rule)) {
        return false;
      }
      if (serviceName !== undefined && alertServiceNameFromRule(rule) !== serviceName) {
        return false;
      }
      return true;
    })
    .map(toAlertRuleSummary);

  return { available: true, rules };
};

/** Creates a Digital Experience alert rule on Universal Alerting from a template input. */
export const createAlertRule = async ({
  services,
  request,
  input,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  input: CreateAlertRuleInput;
}): Promise<AlertRuleSummary> => {
  const client = await getRulesClient(services, request);
  const data = buildAlertRuleData(input, { spaceId: request.spaceId });
  const created = await client.createRule({ data });
  return toAlertRuleSummary(created);
};

/** Enables or disables an existing Digital Experience alert rule. */
export const setAlertRuleEnabled = async ({
  services,
  request,
  id,
  enabled,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  id: string;
  enabled: boolean;
}): Promise<AlertRuleSummary> => {
  const client = await getRulesClient(services, request);
  await assertDigitalExperienceRule(client, id);
  const updated = enabled ? await client.enableRule({ id }) : await client.disableRule({ id });
  return toAlertRuleSummary(updated);
};

/** Deletes an existing Digital Experience alert rule. */
export const deleteAlertRule = async ({
  services,
  request,
  id,
}: {
  services: AlertsServices;
  request: KibanaRequest;
  id: string;
}): Promise<DeleteAlertRuleResponse> => {
  const client = await getRulesClient(services, request);
  await assertDigitalExperienceRule(client, id);
  await client.deleteRule({ id });
  return { id };
};
