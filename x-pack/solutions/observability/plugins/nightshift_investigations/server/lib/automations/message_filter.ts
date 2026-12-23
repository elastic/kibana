/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RE2JS } from 're2js';
import { badRequest } from '@hapi/boom';
import { i18n } from '@kbn/i18n';
import { evaluateKql } from '@kbn/eval-kql';
import {
  buildClassicAlertRowCondition,
  buildSlackRowCondition,
  hasClassicOnlyFilters,
  isAlertRow,
  isSlackRow,
  passesClassic,
  type AlertRow,
  type SlackRow,
} from './generate_workflow_yaml';
import { MESSAGE_FILTER_RULE_TYPE_IDS, supportsMessageFilter } from '../../../common';
import type { NightshiftAutomationAttributes, NightshiftTriggerRow } from './types';

/** Matching time grows with compiled program size times message length. */
const MAX_REGEX_PROGRAM_SIZE = 1000;

type MessageFilterRow = Pick<SlackRow | AlertRow, 'messageFilter' | 'messageFilterMatchMode'>;

const regexFilterOf = ({
  messageFilter,
  messageFilterMatchMode,
}: MessageFilterRow): string | undefined =>
  messageFilterMatchMode === 'regex' ? messageFilter?.trim() || undefined : undefined;

const getPatternError = (pattern: string): string | undefined => {
  let programSize: number;
  try {
    programSize = RE2JS.compile(pattern).programSize();
  } catch {
    return i18n.translate('xpack.nightshiftInvestigations.automations.messageFilterInvalid', {
      defaultMessage: 'Message filter is not a valid regular expression.',
    });
  }
  if (programSize <= MAX_REGEX_PROGRAM_SIZE) return undefined;
  return i18n.translate('xpack.nightshiftInvestigations.automations.messageFilterTooLarge', {
    defaultMessage: 'Message filter is too large. Shorten it or use smaller repeat counts.',
  });
};

const getClassicOnlyFiltersMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.automations.classicOnlyAlertFilters', {
    defaultMessage:
      'Rule type, action group and message filters only apply to Kibana rule alerts. Include Kibana rule alerts in the alert sources, or remove these filters.',
  });

const getUnsupportedMessageFilterRuleTypesMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.automations.unsupportedReasonFilterRuleTypes', {
    defaultMessage:
      'Reason filters only apply to these rule types: {ruleTypeIds}. Select only these rule types, or remove the reason filter.',
    values: { ruleTypeIds: MESSAGE_FILTER_RULE_TYPE_IDS.join(', ') },
  });

const hasMessageFilter = (row: MessageFilterRow): boolean => Boolean(row.messageFilter?.trim());

/**
 * Rejects regex message filters that RE2 cannot compile (no lookarounds or backreferences)
 * or that compile too large to match synchronously, alert filters no selected source carries,
 * and alert reason filters for rule types whose alerts the automations account cannot read.
 */
export const validateTriggerFilters = ({
  trigger,
}: Pick<NightshiftAutomationAttributes, 'trigger'>): void => {
  for (const row of trigger.rows) {
    if (isAlertRow(row) && hasClassicOnlyFilters(row) && !passesClassic(row)) {
      throw badRequest(getClassicOnlyFiltersMessage());
    }
    if (isAlertRow(row) && hasMessageFilter(row) && !supportsMessageFilter(row.ruleTypeIds)) {
      throw badRequest(getUnsupportedMessageFilterRuleTypesMessage());
    }
    if (!isSlackRow(row) && !isAlertRow(row)) continue;
    const pattern = regexFilterOf(row);
    const error = pattern === undefined ? undefined : getPatternError(pattern);
    if (error) throw badRequest(error);
  }
};

/** A substring filter is a case sensitive contains check, as in the Slack trigger condition. */
const matchesMessageFilter = (row: MessageFilterRow, text: unknown): boolean => {
  const filter = row.messageFilter?.trim();
  if (!filter) return true;
  if (typeof text !== 'string') return false;
  const pattern = regexFilterOf(row);
  return pattern === undefined ? text.includes(filter) : RE2JS.compile(pattern).test(text);
};

/**
 * Checks every Slack row again, since the trigger condition leaves regex filters out and the
 * message may have matched another row instead.
 */
export const matchesSlackMessageFilters = (
  rows: NightshiftTriggerRow[],
  event: Record<string, unknown>
): boolean => {
  const slackRows = rows.filter(isSlackRow);
  if (!slackRows.some((row) => regexFilterOf(row) !== undefined)) return true;
  return slackRows.some((row) => {
    const condition = buildSlackRowCondition(row);
    if (condition && !evaluateKql(condition, { event })) return false;
    // A substring filter is already part of the condition.
    return regexFilterOf(row) === undefined || matchesMessageFilter(row, event.text);
  });
};

const classicAlertRowsOf = (rows: NightshiftTriggerRow[]): AlertRow[] =>
  rows.filter(isAlertRow).filter(passesClassic);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * What an alert row message filter needs to decide whether a classic alert starts a run, since the
 * alert status changed event has no reason, so the trigger condition cannot include the filter:
 * - `match`: no filter applies, or a matching row has no filter. Nothing to look up.
 * - `no_match`: only filtered rows match, and the alert's rule type cannot be filtered by reason,
 *   because the automations account cannot read its alerts. Nothing to look up.
 * - `check_reason`: look up the alert's reason and check it against `rows`.
 */
export type AlertMessageFilterPlan =
  | { kind: 'match' }
  | { kind: 'no_match' }
  | { kind: 'check_reason'; rows: AlertRow[] };

export const planAlertMessageFilters = (
  rows: NightshiftTriggerRow[],
  event: Record<string, unknown>
): AlertMessageFilterPlan => {
  const alertRows = classicAlertRowsOf(rows);
  if (!alertRows.some(hasMessageFilter)) return { kind: 'match' };
  // The alert may have matched another row instead.
  const matching = alertRows.filter((row) =>
    evaluateKql(buildClassicAlertRowCondition(row), { event })
  );
  if (matching.some((row) => !hasMessageFilter(row))) return { kind: 'match' };
  const rule = isRecord(event.rule) ? event.rule : {};
  const ruleTypeId = typeof rule.ruleTypeId === 'string' ? rule.ruleTypeId : undefined;
  if (!matching.length || !ruleTypeId || !MESSAGE_FILTER_RULE_TYPE_IDS.includes(ruleTypeId)) {
    return { kind: 'no_match' };
  }
  return { kind: 'check_reason', rows: matching };
};

/** Whether the alert reason matches the message filter of any row. A missing reason never matches. */
export const matchesAlertReason = (rows: AlertRow[], reason: string | undefined): boolean =>
  rows.some((row) => matchesMessageFilter(row, reason));
