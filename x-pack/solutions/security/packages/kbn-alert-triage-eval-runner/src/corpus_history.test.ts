/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { corpusHistoryDetailLinesOf, corpusHistoryLinesOf } from './corpus_history';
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

  it('reads the address and user agent of an aggregated alert from its aggregated fields', () => {
    const aggregated = (id: string, daysBefore: number) =>
      at(id, daysBefore, {
        'source.ip': undefined,
        'user_agent.original': undefined,
        'Esql.source_ip_values': '192.0.2.246',
        'Esql.user_agent_original_values': 'aws-cli/2',
      });
    const now = lineOf(
      corpusHistoryLinesOf([aggregated('now', 0), aggregated('d2', 2), aggregated('d5', 5)]),
      'now'
    );
    expect(now['history.same_source_ip_this_rule_30d']).toBe('2');
    expect(now['history.same_user_agent_for_this_user_30d']).toBe('2');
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

describe('corpusHistoryDetailLinesOf', () => {
  it('lists the earlier alerts of the same rule and user, most recent first, within 30 days and the limit', () => {
    const lines = corpusHistoryDetailLinesOf(
      [
        at('now', 0),
        at('d2', 2, { 'event.action': 'two' }),
        at('d7', 7, { 'event.action': 'seven' }),
        at('d12', 12, { 'event.action': 'twelve' }),
        at('old', 40, { 'event.action': 'old' }),
        at('other-user', 1, { 'user.name': 'bob' }),
        at('later', -3),
      ],
      2
    );
    const now = (lines.get('now') ?? []).map(([field, text]) => `${field}|${text}`);
    expect(now).toHaveLength(2);
    expect(now[0]).toContain('history.earlier_alert_1|2 days before');
    expect(now[0]).toContain('event.action=two');
    expect(now[1]).toContain('history.earlier_alert_2|7 days before');
    expect(now.join('\n')).not.toContain('old');
    expect(now.join('\n')).not.toContain('twelve');
  });

  it('drops an alert older than 30 days even when the limit would leave room for it', () => {
    const lines = corpusHistoryDetailLinesOf(
      [at('now', 0), at('d2', 2), at('d12', 12), at('old', 40, { 'event.action': 'old' })],
      5
    );
    const text = JSON.stringify(lines.get('now'));
    expect(lines.get('now')).toHaveLength(2);
    expect(text).not.toContain('event.action=old');
  });

  it('shows no earlier alert to the first alert, never lists an alert from its own future, and never shows a verdict', () => {
    const lines = corpusHistoryDetailLinesOf([at('first', 5), at('second', 1)], 5);
    expect(lines.get('first')).toEqual([]);
    const text = JSON.stringify(lines.get('second'));
    expect(text).not.toMatch(/attack|benign|true_positive|false_positive/);
  });
});

describe('--history-detail in the plan', () => {
  it('adds the earlier alerts to the text and names the design in the variant key', () => {
    const corpus = [at('a', 0), at('b', 1), at('c', 2)].map((record) => ({
      ...record,
      split: 'dev' as const,
    }));
    const plan = buildPlan(corpus, {
      target: 'decision',
      split: 'dev',
      seed: 's',
      includeMiddle: false,
      batchSize: 1,
      repeats: 1,
      fields: ['analysis'],
      contexts: ['name'],
      redact: [false],
      arms: [],
      esql: [false],
      historyDetail: 5,
    });
    expect(plan.variants[0].variantKey).toContain('history_detail=5');
    expect(plan.requests.find((entry) => entry.recordIds.includes('a'))?.input).toContain(
      'history.earlier_alert_2'
    );
  });
});
