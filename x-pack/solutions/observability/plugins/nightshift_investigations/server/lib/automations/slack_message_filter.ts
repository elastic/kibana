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
import { buildSlackRowCondition, isSlackRow, type SlackRow } from './generate_workflow_yaml';
import type { NightshiftAutomationAttributes, NightshiftTriggerRow } from './types';

/** Matching time grows with compiled program size times message length. */
const MAX_REGEX_PROGRAM_SIZE = 1000;

const regexFilterOf = ({ messageFilter, messageFilterMatchMode }: SlackRow): string | undefined =>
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

/**
 * Rejects regex message filters that RE2 cannot compile (no lookarounds or backreferences)
 * or that compile too large to match synchronously.
 */
export const validateSlackMessageFilters = ({
  trigger,
}: Pick<NightshiftAutomationAttributes, 'trigger'>): void => {
  for (const row of trigger.rows.filter(isSlackRow)) {
    const pattern = regexFilterOf(row);
    const error = pattern === undefined ? undefined : getPatternError(pattern);
    if (error) throw badRequest(error);
  }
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
    const pattern = regexFilterOf(row);
    if (pattern === undefined) return true;
    return typeof event.text === 'string' && RE2JS.compile(pattern).test(event.text);
  });
};
