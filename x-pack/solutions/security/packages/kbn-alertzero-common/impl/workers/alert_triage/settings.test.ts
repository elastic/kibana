/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID } from '../../../constants';
import {
  createDefaultWorkerSettings,
  getCompleteWorkerSettingsSchema,
  getWorkerSettingsDeclaration,
} from '../../worker_settings';
import { formatCrossFieldIssues } from '../../worker_settings/contract';
import {
  ALERT_TRIAGE_DEFAULT_EXTRAS,
  EXCLUDED_RULE_TAG_MAX_LENGTH,
  EXCLUDED_RULE_TAGS_MAX_COUNT,
  getMinBudgetPerHour,
} from './settings';
import { AlertTriageWorkerExtras } from './settings.gen';

const TRIAGE = SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID;

describe('Alert Triage settings', () => {
  it('keeps the rule tag limits the page enforces equal to the schema bounds', () => {
    const withTags = (excludedRuleTags: string[]) =>
      AlertTriageWorkerExtras.safeParse({
        ...createDefaultWorkerSettings(TRIAGE).extras,
        excludedRuleTags,
      }).success;
    const tags = (count: number) => Array.from({ length: count }, (_, i) => `tag-${i}`);

    expect(withTags(tags(EXCLUDED_RULE_TAGS_MAX_COUNT))).toBe(true);
    expect(withTags(tags(EXCLUDED_RULE_TAGS_MAX_COUNT + 1))).toBe(false);
    expect(withTags(['a'.repeat(EXCLUDED_RULE_TAG_MAX_LENGTH)])).toBe(true);
    expect(withTags(['a'.repeat(EXCLUDED_RULE_TAG_MAX_LENGTH + 1)])).toBe(false);
  });
});

describe('Alert Triage budget against the schedule', () => {
  const withBudget = (scheduleInterval: string, budgetPerHour: number) => ({
    ...createDefaultWorkerSettings(TRIAGE),
    scheduleInterval,
    extras: { ...ALERT_TRIAGE_DEFAULT_EXTRAS, budgetPerHour },
  });
  const issuesFor = (settings: ReturnType<typeof withBudget>) =>
    formatCrossFieldIssues(getWorkerSettingsDeclaration(TRIAGE).crossFieldIssues?.(settings) ?? []);

  // A run gets floor(budget * interval / 60) units and the cheapest batch costs 6, so a budget
  // below ceil(360 / interval) would plan nothing on every run.
  it.each([
    ['15m', 24],
    ['5m', 72],
    ['30m', 12],
    ['1h', 10],
    ['1d', 10],
  ])('needs a budget of at least %s -> %i for one run to fund a batch', (interval, min) => {
    expect(getMinBudgetPerHour(interval)).toBe(min);
  });

  it('falls back to the default schedule when none is set', () => {
    expect(getMinBudgetPerHour(undefined)).toBe(getMinBudgetPerHour('15m'));
  });

  it('accepts the least budget that funds a batch and rejects one unit less, naming the field', () => {
    expect(issuesFor(withBudget('15m', 24))).toBe('');
    expect(issuesFor(withBudget('15m', 23))).toMatch(
      /^extras\.budgetPerHour: must be at least 24 for a 15m schedule/
    );
  });

  // The settings contract check cannot compare a schema refinement, and a rule applied on read could
  // make a stored document unreadable, so the schema itself must keep accepting such a document.
  it('leaves the complete schema, which reads stored settings, free of the rule', () => {
    expect(getCompleteWorkerSettingsSchema(TRIAGE).safeParse(withBudget('15m', 10)).success).toBe(
      true
    );
  });
});
