/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HealthCheck } from '../../../common/health';
import {
  getHealthMatchingRulesFailingMessage,
  getHealthNoMatchingRuleMessage,
  getHealthRuleTypeNoAutoRecoverMessage,
  getHealthUnverifiedMessage,
} from '../../routes/error_messages';
import type { NightshiftAutomationRecord, NightshiftTriggerRow } from '../automations/types';
import type { HealthContext } from './types';

const RULE_SEARCH_CAP = 1000;

type AlertRow = Extract<NightshiftTriggerRow, { kind: 'alert' }>;
interface RuleSummary {
  name: string;
  tags: string[];
  enabled: boolean;
  alertTypeId: string;
  executionStatus: { status: string };
}

const matchesName = ({ ruleNamePattern }: AlertRow, name: string): boolean =>
  !ruleNamePattern || name.includes(ruleNamePattern);

const matchesRule = (row: AlertRow, rule: RuleSummary): boolean => {
  if (!matchesName(row, rule.name)) return false;
  const exact = [...(row.ruleNames ?? []), ...(row.tags ?? [])];
  if (exact.length === 0) return true;
  return (
    (row.ruleNames ?? []).includes(rule.name) || (row.tags ?? []).some((t) => rule.tags.includes(t))
  );
};

const dependsOnUnverifiableFilters = ({ severities, alertSources }: AlertRow): boolean =>
  Boolean(severities?.length || alertSources?.length);

export const checkAlertTriggers = async ({
  request,
  alerting,
  getAutomations,
}: HealthContext): Promise<HealthCheck[]> => {
  if (!alerting) return [];
  const automations = await getAutomations();
  const alertAutomations = automations.filter(
    ({ isEnabled, trigger }) => isEnabled && trigger.rows.some(({ kind }) => kind === 'alert')
  );
  if (alertAutomations.length === 0) return [];

  const { data: rules, total } = await (
    await alerting.getRulesClientWithRequest(request)
  ).find({ options: { perPage: RULE_SEARCH_CAP + 1 } });

  const check = (
    { id, name }: NightshiftAutomationRecord,
    status: HealthCheck['status'],
    reason: string
  ): HealthCheck => ({
    area: 'alert_triggers',
    status,
    item: name,
    reason,
    fix: 'none',
    automationId: id,
  });

  return alertAutomations.flatMap((automation): HealthCheck[] => {
    const rows = automation.trigger.rows.filter((row): row is AlertRow => row.kind === 'alert');
    if (total > RULE_SEARCH_CAP || rows.some(dependsOnUnverifiableFilters)) {
      return [check(automation, 'unverified', getHealthUnverifiedMessage())];
    }
    try {
      const matched = rules.filter((rule) => rows.some((row) => matchesRule(row, rule)));
      if (matched.length === 0) {
        return [check(automation, 'warning', getHealthNoMatchingRuleMessage())];
      }
      if (matched.every((r) => !r.enabled || r.executionStatus.status === 'error')) {
        return [check(automation, 'error', getHealthMatchingRulesFailingMessage())];
      }
      const noRecover = matched.some((r) => !alerting.getType(r.alertTypeId).autoRecoverAlerts);
      return noRecover
        ? [check(automation, 'warning', getHealthRuleTypeNoAutoRecoverMessage())]
        : [];
    } catch {
      return [check(automation, 'unverified', getHealthUnverifiedMessage())];
    }
  });
};
