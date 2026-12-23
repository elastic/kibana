/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertRow, SlackRow } from './generate_workflow_yaml';
import type { NightshiftTriggerRow } from './types';
import {
  hasAlertMessageFilters,
  matchesAlertMessageFilters,
  matchesSlackMessageFilters,
  validateTriggerFilters,
} from './message_filter';

const regexRow = (messageFilter: string, overrides: Partial<SlackRow> = {}): SlackRow => ({
  kind: 'slack',
  event: 'message',
  channels: ['C1'],
  messageFilter,
  messageFilterMatchMode: 'regex',
  ...overrides,
});
const channelRow: SlackRow = { kind: 'slack', event: 'message', channels: ['C1'] };

describe('matchesSlackMessageFilters', () => {
  it.each<[string, NightshiftTriggerRow[], string, boolean]>([
    ['passes when no row has a regex', [{ ...channelRow, messageFilter: 'deploy' }], 'x', true],
    ['matches the pattern anywhere', [regexRow('Elevated 5xx')], 'Alert: Elevated 5xx', true],
    ['checks the row filters again', [regexRow('FIRING', { channels: ['C2'] })], 'FIRING', false],
    ['passes a message another row matched', [regexRow('^FIRING'), channelRow], 'RESOLVED', true],
  ])('%s', (_name, rows, text, expected) => {
    expect(
      matchesSlackMessageFilters(rows, { workspace: 'T1', channel: 'C1', sender: 'U1', text })
    ).toBe(expected);
  });
});

const burnRateRow = (overrides: Partial<AlertRow> = {}): AlertRow => ({
  kind: 'alert',
  ruleTypeIds: ['slo.rules.burnRate'],
  messageFilter: '^CRITICAL:',
  messageFilterMatchMode: 'regex',
  ...overrides,
});

const alertEvent = (ruleTypeId = 'slo.rules.burnRate') => ({
  rule: { id: 'r1', name: 'checkout burn rate', ruleTypeId, tags: [] },
  alert: { uuid: 'a1', status: 'active', actionGroup: 'slo.burnRate.alert', severity: null },
});

const CRITICAL_REASON = 'CRITICAL: The burn rate for the past 1h is 20.1';
const HIGH_REASON = 'HIGH: The burn rate for the past 6h is 6.94';

describe('matchesAlertMessageFilters', () => {
  it.each<[string, NightshiftTriggerRow[], string | undefined, boolean]>([
    ['matches the regex on the reason', [burnRateRow()], CRITICAL_REASON, true],
    ['skips a reason the regex does not match', [burnRateRow()], HIGH_REASON, false],
    ['skips an alert without a reason', [burnRateRow()], undefined, false],
    [
      'matches a substring case sensitively',
      [burnRateRow({ messageFilter: 'CRITICAL', messageFilterMatchMode: undefined })],
      'critical burn rate',
      false,
    ],
    [
      'checks the row filters again',
      [burnRateRow({ ruleTypeIds: ['apm.error_rate'] })],
      CRITICAL_REASON,
      false,
    ],
    [
      'passes an alert another row matched',
      [burnRateRow(), { kind: 'alert', ruleNames: ['checkout burn rate'] }],
      HIGH_REASON,
      true,
    ],
    ['passes when no row has a message filter', [{ kind: 'alert' }], HIGH_REASON, true],
  ])('%s', (_name, rows, reason, expected) => {
    expect(matchesAlertMessageFilters(rows, alertEvent(), reason)).toBe(expected);
  });
});

describe('hasAlertMessageFilters', () => {
  it('ignores rows that exclude classic alerts and Slack rows', () => {
    expect(
      hasAlertMessageFilters([
        regexRow('^FIRING'),
        burnRateRow({ alertSources: ['classic'], alertSourceMode: 'exclude' }),
      ])
    ).toBe(false);
    expect(hasAlertMessageFilters([burnRateRow()])).toBe(true);
  });
});

describe('validateTriggerFilters', () => {
  it.each<[string, NightshiftTriggerRow, string | undefined]>([
    ['^Elevated (4|5)xx', regexRow('^Elevated (4|5)xx'), undefined],
    [
      '^(?!Recovered)',
      regexRow('^(?!Recovered)'),
      'Message filter is not a valid regular expression.',
    ],
    [
      '.{999}.{999}',
      regexRow('.{999}.{999}'),
      'Message filter is too large. Shorten it or use smaller repeat counts.',
    ],
    [
      'an alert row regex',
      burnRateRow({ messageFilter: '^(?!HIGH)' }),
      'Message filter is not a valid regular expression.',
    ],
    [
      'alert filters on a row without classic alerts',
      burnRateRow({ messageFilter: undefined, alertSources: ['internal'] }),
      'Rule type, action group and message filters only apply to Kibana rule alerts. Include Kibana rule alerts in the alert sources, or remove these filters.',
    ],
  ])('%s', (_name, row, error) => {
    const validate = () => validateTriggerFilters({ trigger: { rows: [row] } });
    if (error) expect(validate).toThrow(error);
    else expect(validate).not.toThrow();
  });
});
