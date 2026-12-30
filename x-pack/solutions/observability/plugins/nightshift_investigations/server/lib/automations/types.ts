/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertSeverity } from '@kbn/rule-data-utils';
import type { Severity } from '@kbn/significant-events-schema';
import type { PresetSchedule } from '../../../common/automation_schedule';
import type { AlertSourceMode } from '../../../common/automation_limits';

export type AutomationType = 'custom' | 'managed';

export type RuleNameMatchMode = 'substring' | 'regex';
export type MessageFilterMatchMode = 'substring' | 'regex';
export type SlackTriggerEvent = 'message';
export type OverlapPolicy = 'drop' | 'cancel_in_progress' | 'queue';
export type ReasoningMode = 'investigate' | 'observe';
export type CompletionAction = 'create_investigation' | 'post_to_slack' | 'silent';
export type CompletionTargetMode = 'thread' | 'channel' | 'self';

export type NightshiftTriggerRow =
  | {
      kind: 'alert';
      ruleNamePattern?: string;
      ruleNames?: string[];
      ruleNameMatchMode?: RuleNameMatchMode;
      tags?: string[];
      severities?: AlertSeverity[];
      alertSources?: string[];
      alertSourceMode?: AlertSourceMode;
      /** Classic rule type ids, for example `slo.rules.burnRate`. Classic alerts only. */
      ruleTypeIds?: string[];
      /** Action group ids of the rule types, for example `slo.burnRate.alert`. Classic alerts only. */
      actionGroups?: string[];
      /** Matched against the alert reason (`kibana.alert.reason`). Classic alerts only. */
      messageFilter?: string;
      messageFilterMatchMode?: MessageFilterMatchMode;
      /** New configurator alert rows opt out explicitly. Omitted values preserve legacy matching. */
    }
  | {
      kind: 'significant_event';
      severities?: Severity[];
    }
  | (PresetSchedule & { kind: 'schedule' })
  | {
      kind: 'slack';
      event: SlackTriggerEvent;
      channels?: string[];
      users?: string[];
      bots?: string[];
      messageFilter?: string;
      messageFilterMatchMode?: MessageFilterMatchMode;
    };

export interface NightshiftAutomationTrigger {
  rows: NightshiftTriggerRow[];
}

export interface NightshiftAutomationExecution {
  promptTemplate?: string;
  reasoningMode?: ReasoningMode;
  agentId?: string;
  connectorId?: string;
}

export interface NightshiftAutomationCompletion {
  action?: CompletionAction;
  targetMode?: CompletionTargetMode;
  /** Slack channel id or `#name` for `channel` mode. */
  destination?: string;
  /** Slack connector to post through; defaults to the Elastic Slack app connector. */
  connectorId?: string;
}

export interface NightshiftAutomationRuntime {
  dailyDispatchLimit?: number;
  timeoutSeconds?: number;
  dedupeWindowSeconds?: number;
  overlapPolicy?: OverlapPolicy;
}

export interface NightshiftAutomationAttributes {
  name: string;
  description?: string;
  tags?: string[];
  author?: string;
  automationType: AutomationType;
  isEnabled: boolean;
  workflowId?: string;
  trigger: NightshiftAutomationTrigger;
  execution: NightshiftAutomationExecution;
  completions: NightshiftAutomationCompletion[];
  runtime: NightshiftAutomationRuntime;
  createdAt: string;
  updatedAt: string;
}

export interface NightshiftAutomationRecord extends NightshiftAutomationAttributes {
  id: string;
}

export interface NightshiftAutomationBudgetAttributes {
  automationId: string;
  date: string;
  used: number;
}
