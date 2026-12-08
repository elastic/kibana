/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readLatestRiskInputs } from './risk_inputs';
import { readPolicyFindings } from './policy_findings';
import { isSpaceSourceIndex } from './source_record';
import { toActionFields, toIso } from './rows';

describe('rows', () => {
  it('reads the source time from epoch milliseconds or ISO text', () => {
    expect(toIso(1764748800000)).toBe('2025-12-03T08:00:00.000Z');
    expect(toIso('2026-12-03T08:00:00Z')).toBe('2026-12-03T08:00:00.000Z');
    expect(toIso(undefined)).toBeUndefined();
  });

  it('names the exact source record of a rule row', () => {
    const fields = toActionFields({
      action_key: 'c|1',
      source: 'claude_code',
      _index: '.ds-logs-claude_code.events.otel-demo-2026.12.03-000001',
      _id: 'abc',
      'user.email': 'a@example.net',
    });
    expect(fields.sourceRef).toEqual({
      index: '.ds-logs-claude_code.events.otel-demo-2026.12.03-000001',
      id: 'abc',
    });
    expect(fields.account).toBe('a@example.net');
  });
});

describe('isSpaceSourceIndex', () => {
  it("allows this space's source streams and nothing else", () => {
    expect(
      isSpaceSourceIndex('.ds-logs-claude_code.events.otel-demo-2026.12.03-000001', 'demo')
    ).toBe(true);
    expect(isSpaceSourceIndex('logs-endpoint.events.process-demo', 'demo')).toBe(true);
    expect(
      isSpaceSourceIndex('.ds-logs-claude_code.events.otel-other-2026.12.03-000001', 'demo')
    ).toBe(false);
    expect(isSpaceSourceIndex('.security', 'demo')).toBe(false);
    expect(isSpaceSourceIndex('.rule-events', 'demo')).toBe(false);
  });

  it("allows a mock source's own index for the space and no other", () => {
    expect(isSpaceSourceIndex('poc-v3-sources-agent_builder-demo', 'demo')).toBe(true);
    expect(isSpaceSourceIndex('poc-v3-sources-agent_builder-other', 'demo')).toBe(false);
    expect(isSpaceSourceIndex('poc-v3-sources-agent_builder-x-demo', 'demo')).toBe(false);
    expect(isSpaceSourceIndex('poc-v3-sources-*-demo', 'demo')).toBe(false);
    expect(isSpaceSourceIndex('poc-v3-sources-agent_builder-demo,.security', 'demo')).toBe(false);
  });
});

const bucket = ({
  group,
  latest,
  breached = 4,
  data = { action_key: 'c|1', source: 'claude_code', _index: 'i', _id: 'd' },
}: {
  group: string;
  latest: 'breached' | 'recovered';
  breached?: number;
  data?: Record<string, unknown> | null;
}) => ({
  key: { rule: 'ai-security-demo-claude-code-outside-domain', group },
  doc_count: breached + 1,
  breached: {
    doc_count: breached,
    first: { hits: { hits: data ? [{ _source: { data } }] : [] } },
    first_revision: { value: 1 },
    last_revision: { value: 3 },
  },
  latest: { hits: { hits: [{ _source: { status: latest } }] } },
});

describe('readPolicyFindings', () => {
  const read = async (buckets: unknown[]) => {
    const search = jest.fn().mockResolvedValue({ aggregations: { actions: { buckets } } });
    return {
      search,
      result: await readPolicyFindings({ esClient: { search } as never, spaceId: 'demo' }),
    };
  };

  it('turns each distinct action into one finding with the revision of its first match', async () => {
    const { search, result } = await read([bucket({ group: 'g1', latest: 'breached' })]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      policyId: 'claude-code-outside-domain',
      revision: 1,
      latestRevision: 3,
      evaluations: 4,
      groupHash: 'g1',
    });
    expect(result.ruleEvents).toBe(4);
    expect(search.mock.calls[0][0].query.bool.filter).toContainEqual({
      term: { space_id: 'demo' },
    });
  });

  it('still matches while the latest evaluation of its rule and group is a breach', async () => {
    const { result } = await read([
      bucket({ group: 'g1', latest: 'breached' }),
      bucket({ group: 'g2', latest: 'recovered' }),
    ]);
    expect(result.findings.map(({ groupHash, stillMatches }) => [groupHash, stillMatches])).toEqual(
      [
        ['g1', true],
        ['g2', false],
      ]
    );
  });

  it('asks for the latest evaluation by schedule time, with a recovery winning a tie', async () => {
    const { search } = await read([]);
    const { latest } = search.mock.calls[0][0].aggs.actions.aggs;
    expect(latest.top_hits.sort).toEqual([
      { scheduled_timestamp: 'desc' },
      { '@timestamp': 'desc' },
      { status: 'desc' },
    ]);
  });

  it('leaves out a group that only ever recovered, since it has no action to show', async () => {
    const { result } = await read([
      bucket({ group: 'g3', latest: 'recovered', breached: 0, data: null }),
    ]);
    expect(result.findings).toEqual([]);
  });

  it('reads only what a rule found since it was created', async () => {
    const search = jest.fn().mockResolvedValue({ aggregations: { actions: { buckets: [] } } });
    await readPolicyFindings({
      esClient: { search } as never,
      spaceId: 'demo',
      since: { 'ai-security-demo-claude-code-outside-domain': '2026-12-03T10:00:00.000Z' },
    });
    expect(JSON.stringify(search.mock.calls[0][0].query)).toContain('2026-12-03T10:00:00.000Z');
  });
});

describe('readLatestRiskInputs', () => {
  it('names a finding input by its rule and group, since its event ID changes on each evaluation', async () => {
    const search = jest
      .fn()
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                user: {
                  risk: {
                    inputs: [
                      { id: 'alert-1', index: '.alerts-security.alerts-demo' },
                      {
                        id: 'event-9',
                        index: '.ds-.rule-events-2026.12.04-000001',
                        contribution_score: 8.32,
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            { _id: 'event-9', _source: { rule: { id: 'ai-security-demo-x' }, group_hash: 'g1' } },
          ],
        },
      });
    const result = await readLatestRiskInputs({
      esClient: { search } as never,
      spaceId: 'demo',
      entityName: 'user:a@example.org@okta',
    });
    expect(result.inputs).toHaveLength(2);
    expect(result.findings).toEqual([
      { ruleId: 'ai-security-demo-x', groupHash: 'g1', contribution: 8.32 },
    ]);
    // The score saves its ten largest inputs, which the page needs to know a missing one proves nothing.
    expect(result.limit).toBe(10);
    // Only the rule event's ID is read back, and not the alert's.
    expect(search.mock.calls[1][0].query).toEqual({ ids: { values: ['event-9'] } });
  });
});
