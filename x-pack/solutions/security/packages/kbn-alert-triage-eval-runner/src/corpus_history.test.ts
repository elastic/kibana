/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { corpusHistoryLinesOf } from './corpus_history';
import { buildDecisionRequest } from './decision_input';
import { buildPlan } from './plan';
import { attackRecord } from './test_helpers';

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.UTC(2026, 11, 20);

const at = (
  id: string,
  daysBefore: number,
  alert: Record<string, unknown> = {},
  overrides: Partial<CorpusRecord> = {}
): CorpusRecord =>
  attackRecord({
    id,
    scenarioId: `scenario-${id}`,
    alert: {
      'user.name': 'alice',
      'source.ip': '192.0.2.1',
      'user_agent.original': 'curl/8',
      '@timestamp': new Date(BASE - daysBefore * DAY).toISOString(),
      ...alert,
    },
    ...overrides,
  });

const lineOf = (lines: Map<string, ReadonlyArray<readonly [string, string]>>, id: string) =>
  Object.fromEntries(lines.get(id) ?? []);

describe('corpusHistoryLinesOf', () => {
  it('counts only earlier alerts of the same rule and user, so an alert never sees itself or its future', () => {
    const lines = corpusHistoryLinesOf([at('now', 0), at('d3', 3), at('d9', 9), at('later', -2)]);
    expect(lineOf(lines, 'now')['history.same_user_this_rule_30d']).toBe('2');
    expect(lineOf(lines, 'd9')['history.same_user_this_rule_30d']).toBe('0');
    expect(lineOf(lines, 'later')['history.same_user_this_rule_30d']).toBe('3');
  });

  it('stops counting after 30 days and keeps the rule and the user apart', () => {
    const lines = corpusHistoryLinesOf([
      at('now', 0),
      at('old', 31),
      at('edge', 29),
      at('other-rule', 2, {}, { rule: { ...attackRecord().rule, uuid: 'rule-2' } }),
      at('other-user', 2, { 'user.name': 'bob' }),
    ]);
    expect(lineOf(lines, 'now')['history.same_user_this_rule_30d']).toBe('1');
  });

  it('counts address and user agent separately, the agent across rules for the same user', () => {
    const lines = corpusHistoryLinesOf([
      at('now', 0),
      at('same-address', 1, { 'user_agent.original': 'firefox' }),
      at(
        'same-agent-other-rule',
        2,
        { 'source.ip': '198.51.100.9' },
        {
          rule: { ...attackRecord().rule, uuid: 'rule-2' },
        }
      ),
    ]);
    const now = lineOf(lines, 'now');
    expect(now['history.same_source_ip_this_rule_30d']).toBe('1');
    expect(now['history.same_user_agent_for_this_user_30d']).toBe('1');
    expect(now['history.same_user_this_rule_30d']).toBe('1');
  });

  it('leaves out a line whose field the alert does not have', () => {
    const bare = at('bare', 0, { 'source.ip': undefined, 'user_agent.original': undefined });
    expect(Object.keys(lineOf(corpusHistoryLinesOf([bare, at('d1', 1)]), 'bare'))).toEqual([
      'history.same_user_this_rule_30d',
    ]);
  });
});

describe('--corpus-history in the plan', () => {
  const corpus = [at('a', 0), at('b', 1), at('c', 2)].map((record) => ({
    ...record,
    split: 'dev' as const,
  }));
  const options = {
    target: 'decision' as const,
    split: 'dev' as const,
    seed: 's',
    includeMiddle: false,
    batchSize: 1,
    repeats: 1,
    fields: ['analysis' as const],
    contexts: ['name' as const],
    redact: [false],
    arms: [],
    esql: [false],
  };

  it('shows the counts in the alert text and names the design in the variant key', () => {
    const plan = buildPlan(corpus, { ...options, corpusHistory: true });
    expect(plan.variants[0].variantKey).toContain('history=corpus');
    const request = plan.requests.find((entry) => entry.recordIds.includes('a'));
    expect(request?.input).toContain('history.same_user_this_rule_30d: 2');
    expect(buildPlan(corpus, options).requests[0].input).not.toContain('history.');
  });

  it('keeps the lines out of the request unless asked for, in the builder as well', () => {
    expect(
      buildDecisionRequest([corpus[0]], { fields: 'analysis', redact: false, context: 'name' })
        .input
    ).not.toContain('history.');
  });
});
