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

/**
 * Rejects regex message filters that RE2 cannot compile (no lookarounds or backreferences)
 * or that compile too large to match synchronously, and alert filters no selected source carries.
 */
export const validateTriggerFilters = ({
  trigger,
}: Pick<NightshiftAutomationAttributes, 'trigger'>): void => {
  for (const row of trigger.rows) {
    if (isAlertRow(row) && hasClassicOnlyFilters(row) && !passesClassic(row)) {
      throw badRequest(getClassicOnlyFiltersMessage());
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

/** Whether a classic alert must be looked up to check an alert row's message filter. */
export const hasAlertMessageFilters = (rows: NightshiftTriggerRow[]): boolean =>
  classicAlertRowsOf(rows).some((row) => Boolean(row.messageFilter?.trim()));

/**
 * Checks the classic alert rows again against the alert event and the alert's reason, since the
 * event has no reason, so the trigger condition cannot include the message filter, and the alert
 * may have matched another row instead.
 */
export const matchesAlertMessageFilters = (
  rows: NightshiftTriggerRow[],
  event: Record<string, unknown>,
  reason: string | undefined
): boolean => {
  const alertRows = classicAlertRowsOf(rows);
  if (!alertRows.some((row) => Boolean(row.messageFilter?.trim()))) return true;
  return alertRows.some(
    (row) =>
      evaluateKql(buildClassicAlertRowCondition(row), { event }) &&
      matchesMessageFilter(row, reason)
  );
};
