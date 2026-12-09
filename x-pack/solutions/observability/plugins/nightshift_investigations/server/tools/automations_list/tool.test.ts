/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { setupOwnership } from '../../ownership/ownership_test_utils';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';
import { AUTOMATIONS_LIST_TOOL_ID, createAutomationsListTool, summarizeTrigger } from './tool';

const request = httpServerMock.createKibanaRequest();

const automation = (
  overrides: Partial<NightshiftAutomationAttributes>
): NightshiftAutomationAttributes => ({
  name: 'Auto',
  automationType: 'custom',
  isEnabled: true,
  trigger: { rows: [{ kind: 'alert' }] },
  execution: {},
  completions: [],
  runtime: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

/** A fake saved objects client that only finds. */
const fakeSoClient = (attributes: NightshiftAutomationAttributes[]) =>
  ({
    find: async () => ({
      total: attributes.length,
      saved_objects: attributes.map((attrs, index) => ({ id: `a${index}`, attributes: attrs })),
    }),
  }) as never;

const run = async (input: { team?: string }, attributes: NightshiftAutomationAttributes[]) => {
  const { client } = setupOwnership();
  await client.upsertTeam(request, undefined, { name: 'Actionable Observability' });
  const tool = createAutomationsListTool({
    getOwnership: () => client,
    getAutomationsSoClient: () => fakeSoClient(attributes),
    getSpaceId: () => 'default',
  });
  const { results } = (await tool.handler(input, { request } as never)) as {
    results: Array<{ data: any }>;
  };
  return results[0].data;
};

describe('automations list tool', () => {
  it('has the allow-listed id', () => {
    expect(AUTOMATIONS_LIST_TOOL_ID).toBe('platform.nightshift.automations.list');
  });

  it('lists only the named team, by name or slug', async () => {
    const all = [
      automation({ name: 'Mine', teams: ['actionable-observability'], isEnabled: false }),
      automation({ name: 'Other', teams: ['checkout'] }),
      automation({ name: 'No team' }),
    ];

    for (const team of ['Actionable Observability', 'actionable-observability']) {
      const data = await run({ team }, all);
      expect(data.automations).toEqual([
        {
          id: 'a0',
          name: 'Mine',
          enabled: false,
          teams: ['actionable-observability'],
          trigger: 'alert',
        },
      ]);
    }
  });

  it('lists everything without a team', async () => {
    const data = await run({}, [automation({ name: 'A' }), automation({ name: 'B' })]);

    expect(data.total).toBe(2);
  });

  it('summarises triggers briefly', () => {
    expect(
      summarizeTrigger({
        rows: [
          { kind: 'alert', ruleNamePattern: 'checkout', severities: ['critical'] },
          { kind: 'schedule', schedulePreset: 'daily', time: '09:00' },
        ],
      })
    ).toBe('alert: "checkout", severity critical; schedule: daily');
  });
});
