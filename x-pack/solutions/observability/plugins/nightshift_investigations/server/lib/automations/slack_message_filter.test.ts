/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackRow } from './generate_workflow_yaml';
import type { NightshiftTriggerRow } from './types';
import { matchesSlackMessageFilters, validateSlackMessageFilters } from './slack_message_filter';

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

describe('validateSlackMessageFilters', () => {
  it.each([
    ['^Elevated (4|5)xx', undefined],
    ['^(?!Recovered)', 'Message filter is not a valid regular expression.'],
    ['.{999}.{999}', 'Message filter is too large. Shorten it or use smaller repeat counts.'],
  ])('%s', (pattern, error) => {
    const validate = () => validateSlackMessageFilters({ trigger: { rows: [regexRow(pattern)] } });
    if (error) expect(validate).toThrow(error);
    else expect(validate).not.toThrow();
  });
});
