/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RE2JS } from 're2js';
import { evaluateKql } from '@kbn/eval-kql';
import { buildSlackRowCondition, isSlackRow, type SlackRow } from './generate_workflow_yaml';
import type { NightshiftTriggerRow } from './types';

/** Matching time grows with compiled program size times message length. */
const MAX_REGEX_PROGRAM_SIZE = 1000;

const regexFilterOf = ({ messageFilter, messageFilterMatchMode }: SlackRow): string | undefined =>
  messageFilterMatchMode === 'regex' ? messageFilter?.trim() || undefined : undefined;

/**
 * Whether `pattern` compiles as RE2, which runs in linear time and has no lookarounds or
 * backreferences, into a program small enough to match synchronously.
 */
export const isRe2Pattern = (pattern: string): boolean => {
  try {
    return RE2JS.compile(pattern).programSize() <= MAX_REGEX_PROGRAM_SIZE;
  } catch {
    return false;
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
