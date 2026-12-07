/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup, EventTypeOpts, Logger } from '@kbn/core/server';

import {
  type api_detection_engine_model_rule_schema_RuleResponse as RuleResponse,
  api_detection_engine_model_rule_schema_utils_isCustomizedPrebuiltRule as isCustomizedPrebuiltRule,
} from '@kbn/security-solution-detection-common';
import type { RuleAlertType } from '../../../rule_schema';
import {
  DETECTION_RULE_DUPLICATE_EVENT,
  DETECTION_RULE_IMPORT_EVENT,
  DETECTION_RULE_INSTALL_EVENT,
} from '../../../../telemetry/event_based/events';
import type {
  BulkCreatePrebuiltRulesArgs,
  BulkCreatePrebuiltRulesResult,
} from './detection_rules_client_interface';
import { createDefaultExternalRuleSource } from './mergers/rule_source/create_default_external_rule_source';

export type RuleLifecycleTelemetryData = Pick<RuleResponse, 'id' | 'type' | 'rule_source'>;

export interface RuleLifecycleTelemetry {
  ruleId: string;
  ruleType: RuleResponse['type'];
  isPrebuilt: boolean;
  isCustomized: boolean;
}

export function sendRuleLifecycleTelemetryEvent(
  analytics: AnalyticsServiceSetup,
  eventType: EventTypeOpts<RuleLifecycleTelemetry>,
  rule: RuleLifecycleTelemetryData,
  logger?: Logger
): void {
  try {
    analytics.reportEvent(eventType.eventType, createRuleLifecycleTelemetryEvent(rule));
  } catch (e) {
    // we don't want telemetry errors to impact the main flow
    logger?.debug(`Failed to send ${eventType.eventType} telemetry`, e);
  }
}

export function sendRuleInstallTelemetryEvents(
  analytics: AnalyticsServiceSetup,
  {
    rules,
    results,
  }: {
    rules: BulkCreatePrebuiltRulesArgs['rules'];
    results: BulkCreatePrebuiltRulesResult['results'];
  },
  logger?: Logger
): void {
  const typeByRule = new Map(rules.map((rule) => [`${rule.rule_id}:${rule.version}`, rule.type]));
  for (const { id, rule_id: ruleId, version } of results) {
    const type = typeByRule.get(`${ruleId}:${version}`);
    if (type) {
      sendRuleLifecycleTelemetryEvent(
        analytics,
        DETECTION_RULE_INSTALL_EVENT,
        { id, type, rule_source: createDefaultExternalRuleSource() },
        logger
      );
    }
  }
}

export type RuleImportOutcome = 'created' | 'updated' | 'skipped';

export type RuleImportTelemetryData = RuleLifecycleTelemetryData & { outcome: RuleImportOutcome };

export interface RuleImportTelemetry extends RuleLifecycleTelemetry {
  outcome: RuleImportOutcome;
}

export function sendRuleImportTelemetryEvents(
  analytics: AnalyticsServiceSetup,
  rules: RuleImportTelemetryData[],
  logger?: Logger
): void {
  for (const rule of rules) {
    try {
      const event: RuleImportTelemetry = {
        ...createRuleLifecycleTelemetryEvent(rule),
        outcome: rule.outcome,
      };
      analytics.reportEvent(DETECTION_RULE_IMPORT_EVENT.eventType, event);
    } catch (e) {
      // we don't want telemetry errors to impact the main flow
      logger?.debug(`Failed to send ${DETECTION_RULE_IMPORT_EVENT.eventType} telemetry`, e);
    }
  }
}

export interface RuleDuplicateTelemetry {
  ruleId: string;
  sourceRuleId: string;
  ruleType: string;
  isPrebuiltSource: boolean;
  isCustomizedSource: boolean;
}

export function sendRuleDuplicateTelemetryEvent(
  analytics: AnalyticsServiceSetup,
  params: { createdRule: RuleAlertType; sourceRule: RuleAlertType },
  logger?: Logger
): void {
  try {
    const event = createRuleDuplicateTelemetryEvent(params);
    analytics.reportEvent(DETECTION_RULE_DUPLICATE_EVENT.eventType, event);
  } catch (e) {
    // we don't want telemetry errors to impact the main flow
    logger?.debug('Failed to send detection rule duplicate telemetry', e);
  }
}

function createRuleLifecycleTelemetryEvent(
  rule: RuleLifecycleTelemetryData
): RuleLifecycleTelemetry {
  return {
    ruleId: rule.id,
    ruleType: rule.type,
    isPrebuilt: rule.rule_source.type === 'external',
    isCustomized: isCustomizedPrebuiltRule(rule),
  };
}

function createRuleDuplicateTelemetryEvent({
  createdRule,
  sourceRule,
}: {
  createdRule: RuleAlertType;
  sourceRule: RuleAlertType;
}): RuleDuplicateTelemetry {
  const ruleSource = sourceRule.params.ruleSource;

  return {
    ruleId: createdRule.id,
    sourceRuleId: sourceRule.id,
    ruleType: sourceRule.params.type,
    isPrebuiltSource: ruleSource?.type === 'external',
    isCustomizedSource: ruleSource?.type === 'external' && ruleSource.isCustomized,
  };
}
