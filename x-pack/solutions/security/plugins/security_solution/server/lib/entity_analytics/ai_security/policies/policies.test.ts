/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
});

describe('readPolicyFindings', () => {
  it('turns each distinct action into one finding with the revision of its first match', async () => {
    const search = jest.fn().mockResolvedValue({
      aggregations: {
        actions: {
          buckets: [
            {
              key: { rule: 'ai-security-demo-claude-code-outside-domain', action: 'c|1' },
              doc_count: 4,
              first: {
                hits: {
                  hits: [
                    {
                      _source: {
                        data: { action_key: 'c|1', source: 'claude_code', _index: 'i', _id: 'd' },
                      },
                    },
                  ],
                },
              },
              first_revision: { value: 1 },
              last_revision: { value: 3 },
            },
          ],
        },
      },
    });
    const result = await readPolicyFindings({ esClient: { search } as never, spaceId: 'demo' });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      policyId: 'claude-code-outside-domain',
      revision: 1,
      latestRevision: 3,
      evaluations: 4,
    });
    expect(result.ruleEvents).toBe(4);
    expect(search.mock.calls[0][0].query.bool.filter).toContainEqual({
      term: { space_id: 'demo' },
    });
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
