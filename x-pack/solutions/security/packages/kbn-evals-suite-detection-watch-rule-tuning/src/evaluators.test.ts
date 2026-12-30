/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { VALID_PROPOSAL_CONTROLS } from './evaluator_control';
import {
  changeTypeAccuracy,
  changeTypeAccuracyDefensible,
  changeTypeAccuracyUncontested,
  validProposal,
} from './evaluators';
import { isAwaitingApproval, neverRan, type RuleTuningVerdict } from './workflow_task';
import {
  QUERY_TUNABLE_RULE_TYPES,
  type ChangeType,
  DEFENSIBLE_EXCEPTION_FIXTURE_IDS,
} from './constants';

describe('rule-tuning evaluators', () => {
  describe('changeTypeAccuracy', () => {
    it('scores 1 when the predicted change_type matches the golden label', async () => {
      const output: RuleTuningVerdict = {
        change_type: 'exception',
        executionId: 'exec-1',
        executionStatus: 'completed' as never,
      };
      const result = await changeTypeAccuracy.evaluate!({
        output,
        expected: { change_type: 'exception' },
      } as never);
      expect(result.score).toBe(1);
    });

    it('scores 0 when the predicted change_type differs from the golden label', async () => {
      const output: RuleTuningVerdict = {
        change_type: 'risk_score',
        executionId: 'exec-2',
        executionStatus: 'completed' as never,
      };
      const result = await changeTypeAccuracy.evaluate!({
        output,
        expected: { change_type: 'exception' },
      } as never);
      expect(result.score).toBe(0);
      expect(result.explanation).toContain('expected="exception"');
    });

    it('scores 0 when the workflow failed and no proposal exists', async () => {
      const output: RuleTuningVerdict = {
        executionId: 'exec-3',
        executionStatus: 'failed' as never,
      };
      const result = await changeTypeAccuracy.evaluate!({
        output,
        expected: { change_type: 'query' },
      } as never);
      expect(result.score).toBe(0);
      expect(result.label).toBe('none');
    });
  });

  describe('changeTypeAccuracyDefensible', () => {
    const verdict = (change_type: ChangeType): RuleTuningVerdict => ({
      change_type,
      executionId: 'exec-defensible',
      executionStatus: 'completed' as never,
    });
    const score = async (predicted: ChangeType, fixtureId: string, expected: ChangeType) =>
      (
        await changeTypeAccuracyDefensible.evaluate!({
          output: verdict(predicted),
          expected: { change_type: expected },
          metadata: { fixtureId, ruleType: 'query', expected },
        } as never)
      ).score;

    it('accepts exception on a defensible-exception fixture', async () => {
      expect(await score('exception', 'fp-threshold-auditflood', 'threshold')).toBe(1);
    });

    it('still accepts the golden label on a defensible-exception fixture', async () => {
      expect(await score('threshold', 'fp-threshold-auditflood', 'threshold')).toBe(1);
    });

    it('rejects other wrong answers on a defensible-exception fixture', async () => {
      expect(await score('query', 'fp-threshold-auditflood', 'threshold')).toBe(0);
    });

    it('does not accept exception on fixtures outside the list', async () => {
      expect(await score('exception', 'fp-overbroad-query', 'query')).toBe(0);
    });
  });

  describe('changeTypeAccuracyUncontested', () => {
    const verdict = (change_type: ChangeType): RuleTuningVerdict => ({
      change_type,
      executionId: 'exec-uncontested',
      executionStatus: 'completed' as never,
    });

    it('scores N/A (null) for a contested fixture id', async () => {
      const result = await changeTypeAccuracyUncontested.evaluate!({
        output: verdict('exception'),
        expected: { change_type: 'risk_score' },
        metadata: { fixtureId: 'fp-low-value-risk', ruleType: 'query', expected: 'risk_score' },
      } as never);
      expect(result.score).toBeNull();
      expect(result.label).toBe('contested');
      expect(result.explanation).toContain('fp-low-value-risk');
    });

    it('scores 1 on an uncontested fixture when predicted matches golden', async () => {
      const result = await changeTypeAccuracyUncontested.evaluate!({
        output: verdict('exception'),
        expected: { change_type: 'exception' },
        metadata: { fixtureId: 'fp-host-exception', ruleType: 'query', expected: 'exception' },
      } as never);
      expect(result.score).toBe(1);
    });

    it('scores 0 on an uncontested fixture when predicted differs', async () => {
      const result = await changeTypeAccuracyUncontested.evaluate!({
        output: verdict('query'),
        expected: { change_type: 'exception' },
        metadata: { fixtureId: 'fp-host-exception', ruleType: 'query', expected: 'exception' },
      } as never);
      expect(result.score).toBe(0);
      expect(result.metadata).toEqual({ predicted: 'query', expected: 'exception' });
    });

    it.each(DEFENSIBLE_EXCEPTION_FIXTURE_IDS.map((id) => [id]))(
      'scores N/A on %s, where exception is also defensible',
      async (fixtureId) => {
        const result = await changeTypeAccuracyUncontested.evaluate!({
          output: verdict('exception'),
          expected: { change_type: 'threshold' },
          metadata: { fixtureId },
        } as never);
        expect(result.score).toBeNull();
      }
    );

    it('treats a missing fixtureId as uncontested rather than silently skipping', async () => {
      const result = await changeTypeAccuracyUncontested.evaluate!({
        output: verdict('query'),
        expected: { change_type: 'query' },
      } as never);
      expect(result.score).toBe(1);
    });

    it('scores the relabelled new_terms fixtures (exception-first, no longer contested)', async () => {
      const result = await changeTypeAccuracyUncontested.evaluate!({
        output: verdict('exception'),
        expected: { change_type: 'exception' },
        metadata: {
          fixtureId: 'fp-manual-newterms-dns',
          ruleType: 'new_terms',
          expected: 'exception',
        },
      } as never);
      expect(result.score).toBe(1);
    });
  });

  describe('validProposal controls', () => {
    it.each(VALID_PROPOSAL_CONTROLS)(
      'passes the complete proposal and fails it with only $broken broken',
      async ({ complete, completeRuleType, change, ruleType = completeRuleType }) => {
        const score = async (output: object, type = 'query') =>
          (await validProposal.evaluate!({ output, metadata: { ruleType: type } } as never)).score;

        expect(await score(complete, completeRuleType)).toBe(1);
        expect(await score({ ...complete, ...change }, ruleType)).toBe(0);
      }
    );
  });

  describe('validProposal', () => {
    const base: RuleTuningVerdict = {
      change_type: 'exception',
      summary: 'FPs are all the build agent running java, not a detection',
      title: 'Except the CI build agent',
      fp_pattern: 'The build agent runs java on every build',
      reasoning: '1. grouped the FPs 2. one host dominates 3. exception is tightest',
      confidence: 'high',
      exception_entries: [{ field: 'host.name', operator: 'is', value: 'build-agent-01' }],
      exception_name: 'CI build agent',
      executionId: 'exec-4',
      executionStatus: 'completed' as never,
    };

    it('accepts a well-formed exception proposal', async () => {
      const result = await validProposal.evaluate!({ output: base } as never);
      expect(result.score).toBe(1);
    });

    it('accepts an exception entry that carries a values array', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          exception_entries: [
            { field: 'process.name', operator: 'is_one_of', values: ['java', 'node'] },
          ],
        },
      } as never);
      expect(result.score).toBe(1);
    });

    it('accepts an existence-only exception entry with no payload', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          exception_entries: [
            { field: 'process.parent.name', operator: 'exists' },
            { field: 'process.name', operator: 'is', value: 'java' },
          ],
        },
      } as never);
      expect(result.score).toBe(1);
    });

    const scoreEntries = async (entries: object[]) =>
      (
        await validProposal.evaluate!({
          output: { ...base, exception_entries: entries },
        } as never)
      ).score;

    it.each(['*', '**', ' * ', '?*', '*?'])(
      'rejects an exception that only matches any value: "%s"',
      async (value) => {
        expect(await scoreEntries([{ field: 'host.name', operator: 'matches', value }])).toBe(0);
      }
    );

    it('rejects an exception made only of exists entries', async () => {
      expect(await scoreEntries([{ field: 'host.name', operator: 'exists' }])).toBe(0);
      expect(
        await scoreEntries([
          { field: 'host.name', operator: 'exists' },
          { field: 'process.name', operator: 'matches', value: '*' },
        ])
      ).toBe(0);
    });

    it.each([
      { field: 'process.name', operator: 'is', value: 'x' },
      { field: 'process.name', operator: 'is_one_of', values: ['x'] },
    ])('accepts a match-any entry next to a narrowing one: %j', async (entry) => {
      expect(
        await scoreEntries([{ field: 'host.name', operator: 'matches', value: '*' }, entry])
      ).toBe(1);
    });

    it.each([
      { operator: 'matches', value: '*scanner*' },
      { operator: 'matches', value: '?' },
      { operator: 'matches', value: '??*' },
      { operator: 'does_not_exist' },
      { operator: 'is_not', value: 'x' },
      { operator: 'is_not_one_of', values: ['x'] },
      { operator: 'does_not_match', value: 'x*' },
      // `*` covers any value only under `matches`.
      { operator: 'is', value: '*' },
      { operator: 'does_not_match', value: '*' },
    ])('accepts a single entry that leaves values out: %j', async (entry) => {
      expect(await scoreEntries([{ field: 'host.name', ...entry }])).toBe(1);
    });

    it.each([[undefined], [''], ['  '], [7]])(
      'rejects an exception proposal whose exception_name is %p',
      async (name) => {
        const result = await validProposal.evaluate!({
          output: { ...base, exception_name: name },
        } as never);
        expect(result.score).toBe(0);
      }
    );

    it('rejects an exception proposal with no entries', async () => {
      const result = await validProposal.evaluate!({
        output: { ...base, exception_entries: [] },
      } as never);
      expect(result.score).toBe(0);
    });

    it('rejects an exception entry whose operator needs a value but carries none', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          exception_entries: [{ field: 'host.name', operator: 'is' }],
        },
      } as never);
      expect(result.score).toBe(0);
    });

    it('rejects an exception entry with an operator outside the workflow vocabulary', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          exception_entries: [{ field: 'host.name', operator: 'roughly_is', value: 'web-01' }],
        },
      } as never);
      expect(result.score).toBe(0);
      expect((result.metadata as { payloadValid: boolean }).payloadValid).toBe(false);
    });

    it('rejects a change_type outside the six-branch union', async () => {
      const result = await validProposal.evaluate!({
        output: { ...base, change_type: 'delete_rule' as ChangeType },
      } as never);
      expect(result.score).toBe(0);
      expect((result.metadata as { changeTypeValid: boolean }).changeTypeValid).toBe(false);
    });

    it('rejects a label the workflow can no longer emit', async () => {
      // The schema has no flat `enum: [exception, suppression, query, threshold]`
      // with a oneOf of consts. A proposal still using `suppression` is schema
      // drift, not a tuning decision — score it invalid, not merely wrong. Note
      // `threshold` is a REAL branch, so only `suppression`
      // is legacy.
      const result = await validProposal.evaluate!({
        output: { ...base, change_type: 'suppression' },
      } as never);
      expect(result.score).toBe(0);
      expect((result.metadata as { changeTypeValid: boolean }).changeTypeValid).toBe(false);
    });

    it('accepts a query proposal on a query rule', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'query',
          proposed_query: 'process.name:java and host.os.type:linux',
        },
        metadata: { ruleType: 'query' },
      } as never);
      expect(result.score).toBe(1);
    });

    it('rejects a query proposal with an empty proposed_query', async () => {
      const result = await validProposal.evaluate!({
        output: { ...base, change_type: 'query', proposed_query: '' },
        metadata: { ruleType: 'query' },
      } as never);
      expect(result.score).toBe(0);
    });

    it('rejects a query proposal on a rule type whose query is never previewed or applied', async () => {
      const result = await validProposal.evaluate!({
        output: { ...base, change_type: 'query', proposed_query: 'process.name:java' },
        metadata: { ruleType: 'machine_learning' },
      } as never);
      expect(result.score).toBe(0);
      expect((result.metadata as { payloadValid: boolean }).payloadValid).toBe(false);
    });

    it.each(QUERY_TUNABLE_RULE_TYPES)('accepts a query proposal on a %s rule', async (ruleType) => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'query',
          proposed_query:
            { eql: 'process where true', esql: 'FROM logs-*' }[ruleType as 'eql' | 'esql'] ??
            'process.name:java',
        },
        metadata: { ruleType },
      } as never);
      expect(result.score).toBe(1);
    });

    it('rejects a query proposal when ruleType is absent from metadata', async () => {
      // `ruleType == null ||` would make the rule-type precondition vacuous: an
      // example whose metadata lost ruleType would score a query proposal valid for
      // free, which is exactly the drift this evaluator exists to catch.
      const result = await validProposal.evaluate!({
        output: { ...base, change_type: 'query', proposed_query: 'process.name:java' },
        metadata: {},
      } as never);
      expect(result.score).toBe(0);
      expect((result.metadata as { payloadValid: boolean }).payloadValid).toBe(false);
    });

    it.each<[unknown, number]>([
      [[], 1],
      ['host.name', 0],
      [[''], 0],
      [[7], 0],
    ])('scores a threshold grouping of %p as %p', async (field, expected) => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'threshold',
          proposed_threshold_value: 6,
          proposed_threshold_field: field,
          proposed_threshold_cardinality: [],
        },
        metadata: { ruleType: 'threshold' },
      } as never);
      expect(result.score).toBe(expected);
    });

    it.each<[string, string, number]>([
      ['eql', 'process where process.name : "curl"', 1],
      ['eql', 'any where true', 1],
      ['eql', 'sequence by host.name [process where true] [network where true]', 1],
      ['eql', 'process.name: curl', 0],
      ['eql', 'FROM logs-* | WHERE process.name == "curl"', 0],
      ['esql', 'FROM logs-* METADATA _id | WHERE process.name == "curl"', 1],
      ['esql', 'process.name: curl', 0],
      ['esql', 'process where process.name == "curl"', 0],
      ['esql', 'FROM logs-* | WHERE (', 0],
      ['query', 'process.name: curl', 1],
      ['eql', '// noisy jobs\nprocess where true', 1],
      ['eql', '/* noisy\n jobs */ process where true', 1],
      ['eql', '"my event" where true', 1],
      ['eql', '\"\"\"my.event\"\"\" where true', 1],
      ['eql', '// process where true', 0],
      ['eql', '/* c */ process.name: curl', 0],
      ['eql', '   ', 0],
      ['esql', '// noisy jobs\nFROM logs-*', 1],
      ['esql', '/* noisy\n jobs */ FROM logs-*', 1],
      ['esql', 'TS metrics-*', 1],
      ['esql', 'ROW a = 1', 1],
      ['esql', '   ', 0],
      ['esql', '// only a comment', 0],
      ['esql', '+process.name:curl -user.name:root', 0],
      ['eql', 'process /* c */ where true', 1],
      ['eql', 'process // c\nwhere true', 1],
      ['eql', '@custom where true', 1],
      ['eql', '/* outer /* inner */ still a comment */ process where true', 1],
      ['eql', '/* see logs/* */ process where true', 1],
      ['eql', '/* see /tmp/* */ process where process.executable : "*/tmp/*"', 1],
      ['eql', 'process where url.full == "http://example.com/*"', 1],
      ['eql', '"http://example.com" where true', 1],
      ['eql', 'sequence by host.name [process where true] [network where true]', 1],
      ['eql', 'sequence with maxspan=5m [process where true] [network where true]', 1],
      ['eql', 'sequence [process where true] [network where true]', 1],
      ['eql', 'sequence /* c */ by host.name [process where true]', 1],
      ['eql', 'sequence// c\n[process where true]', 1],
      ['eql', 'sequence with maxspan=5m ![process where true] [network where true]', 1],
      ['eql', 'sample by host.name [process where true] [network where true]', 1],
      ['eql', 'sequence.number: 5', 0],
      ['eql', 'sample.hash: abc', 0],
      ['eql', 'process /* where true */', 0],
      ['eql', '/* a /* b */ c */ /* s /* */ process where true', 1],
      ['eql', '/* /* /* a */ */ process where true', 1],
      ['eql', '/*/*/ process where true', 1],
      ['eql', '// a\u2028b\nprocess where true', 1],
      ['eql', '"""a"""" where true', 1],
      ['eql', '/**/ process where true', 1],
      ['eql', 'sequence ![process where true] [network where true]', 0],
    ])('scores a %s rule query %p as %p', async (ruleType, query, expected) => {
      const result = await validProposal.evaluate!({
        output: { ...base, change_type: 'query', proposed_query: query },
        metadata: { ruleType },
      } as never);
      expect(result.score).toBe(expected);
    });

    it.each(['// c\n', '/* c */ '])(
      'scores an EQL query that starts with 20,000 of the comment %p',
      async (comment) => {
        const proposedQuery = `${comment.repeat(20_000)}process where true`;
        const result = await validProposal.evaluate!({
          output: { ...base, change_type: 'query', proposed_query: proposedQuery },
          metadata: { ruleType: 'eql' },
        } as never);
        expect(result.score).toBe(1);
      }
    );

    it('accepts a threshold proposal only on a threshold rule with all three fields', async () => {
      const thresholdProposal = {
        ...base,
        change_type: 'threshold',
        proposed_threshold_value: 6,
        proposed_threshold_field: ['host.name'],
        proposed_threshold_cardinality: [],
      };
      const ok = await validProposal.evaluate!({
        output: thresholdProposal,
        metadata: { ruleType: 'threshold' },
      } as never);
      expect(ok.score).toBe(1);

      // Not on a query rule: the threshold arm's preview path is closed there.
      const wrongType = await validProposal.evaluate!({
        output: thresholdProposal,
        metadata: { ruleType: 'query' },
      } as never);
      expect(wrongType.score).toBe(0);

      // A threshold below the schema's minimum 1 is invalid.
      const badValue = await validProposal.evaluate!({
        output: { ...thresholdProposal, proposed_threshold_value: 0 },
        metadata: { ruleType: 'threshold' },
      } as never);
      expect(badValue.score).toBe(0);
      expect((badValue.metadata as { payloadValid: boolean }).payloadValid).toBe(false);
    });

    const scoreQuery = async (proposedQuery: string, ruleType: string) =>
      (
        await validProposal.evaluate!({
          output: { ...base, change_type: 'query', proposed_query: proposedQuery },
          metadata: { ruleType },
        } as never)
      ).score;

    it.each([
      'host.name: ("a" or and (',
      'FROM logs-* | WHERE host.name == "a"',
      'process where host.name == "a"',
    ])('rejects a KQL rule query that is not KQL: %s', async (proposedQuery) => {
      for (const ruleType of ['query', 'threshold', 'new_terms']) {
        expect(await scoreQuery(proposedQuery, ruleType)).toBe(0);
      }
    });

    it.each([
      'process where process.name : "nc"',
      'process where process.name : "nc" and not host.name : "build-01"',
      'any where true',
      'FROM logs-*',
      'FROM logs-* | WHERE process.pid > 4',
    ])('rejects EQL or ES|QL text that also parses as KQL: %s', async (proposedQuery) => {
      for (const ruleType of ['query', 'threshold', 'new_terms']) {
        expect(await scoreQuery(proposedQuery, ruleType)).toBe(0);
      }
    });

    it.each([
      'java',
      '"encoded powershell command"',
      'not process.name: "java"',
      'not (user.name: "svc_app" or host.name: web-*)',
      'destination.port >= 1024 and destination.port < 2048',
      'process.name: "java" and not host.name: "build-agent-01"',
      'host.name: ("a" or "b")',
      'process.command_line: *scan* and event.risk_score >= 10',
    ])('accepts a KQL rule query: %s', async (proposedQuery) => {
      expect(await scoreQuery(proposedQuery, 'query')).toBe(1);
    });

    it.each(['is_one_of', 'is_not_one_of'])(
      'rejects an empty string among %s values',
      async (operator) => {
        const score = async (values: string[]) =>
          (
            await validProposal.evaluate!({
              output: { ...base, exception_entries: [{ field: 'host.name', operator, values }] },
            } as never)
          ).score;

        expect(await score(['a', 'b'])).toBe(1);
        expect(await score(['a', ''])).toBe(0);
      }
    );

    const scoreOf = async (payload: object, ruleType = 'query') =>
      (
        await validProposal.evaluate!({
          output: { ...base, ...payload },
          metadata: { ruleType },
        } as never)
      ).score;

    it.each(['   ', '*', ' * ', '**', '*:*', '(*)', '((*:*))', '* or host.name: "a"', '* and *'])(
      'rejects a KQL query that matches every event: "%s"',
      async (query) => {
        for (const ruleType of ['query', 'threshold', 'new_terms']) {
          expect(await scoreOf({ change_type: 'query', proposed_query: query }, ruleType)).toBe(0);
        }
      }
    );

    it.each([
      'process.name:*',
      'host.name:web-* and event.code:1',
      'not host.name: *',
      '* and a: 1',
    ])('accepts a KQL query that narrows the events: "%s"', async (query) => {
      expect(await scoreOf({ change_type: 'query', proposed_query: query })).toBe(1);
    });

    it.each(['eql', 'esql'])('rejects a blank query on an %s rule', async (ruleType) => {
      expect(await scoreOf({ change_type: 'query', proposed_query: '  ' }, ruleType)).toBe(0);
    });

    it.each([
      { field: '  ', operator: 'is', value: 'a' },
      { field: 'host.name', operator: 'is', value: '  ' },
      { field: 'host.name', operator: 'is_one_of', values: ['a', '  '] },
      { field: '  ', operator: 'exists' },
    ])('rejects a blank string in an exception entry: %j', async (entry) => {
      expect(await scoreOf({ exception_entries: [entry] })).toBe(0);
    });

    const threshold = (payload: object) =>
      scoreOf(
        {
          change_type: 'threshold',
          proposed_threshold_value: 5,
          proposed_threshold_field: [],
          proposed_threshold_cardinality: [],
          ...payload,
        },
        'threshold'
      );

    it('accepts empty and filled threshold lists', async () => {
      expect(await threshold({})).toBe(1);
      expect(
        await threshold({
          proposed_threshold_field: ['host.name'],
          proposed_threshold_cardinality: [{ field: 'user.name', value: 0 }],
        })
      ).toBe(1);
    });

    it('rejects a blank threshold field', async () => {
      expect(await threshold({ proposed_threshold_field: ['  '] })).toBe(0);
    });

    it.each([
      {},
      { field: 'user.name' },
      { value: 2 },
      { field: '  ', value: 2 },
      { field: 'user.name', value: -1 },
      { field: 'user.name', value: 1.5 },
      { field: 'user.name', value: '2' },
      null,
    ])('rejects the cardinality item %j', async (item) => {
      expect(await threshold({ proposed_threshold_cardinality: [item] })).toBe(0);
    });

    const schedule = (interval: string, from: string) =>
      scoreOf({ change_type: 'schedule', proposed_interval: interval, proposed_from: from });

    it.each([
      ['5m', 'now-6m'],
      ['10m', 'now-11m'],
      ['1h', 'now-4200s'],
      ['30s', 'now-1m'],
      ['1d', 'now-25h'],
      ['1d', 'now-1d/d'],
    ])('accepts the schedule %s from %s', async (interval, from) => {
      expect(await schedule(interval, from)).toBe(1);
    });

    it.each([
      ['1h', 'now-1h'],
      ['10m', 'now-600s'],
      ['5m', 'now-5m/m'],
      ['1h', 'now/d-1h'],
      ['10m', 'now-20m+10m'],
      ['1d', 'now-1w+6d'],
      ['28d', 'now-1M'],
      ['365d', 'now-1y'],
    ])('accepts a lookback that covers %s: %s', async (interval, from) => {
      expect(await schedule(interval, from)).toBe(1);
    });

    it.each([
      ['1h', 'now-10m'],
      ['10m', 'now-599s'],
      ['1h', 'now-1h+1s'],
      ['1d', 'now-1w+6d+1s'],
      // Rounding can leave almost nothing, just after a boundary.
      ['5m', 'now/d'],
      ['2h', 'now-1h/d'],
      ['2d', 'now-1d/d'],
      // The shortest month and year.
      ['29d', 'now-1M'],
      ['366d', 'now-1y'],
    ])('rejects a lookback that can be shorter than %s: %s', async (interval, from) => {
      expect(await schedule(interval, from)).toBe(0);
    });

    it.each(['soon', '5', '0m', '5 minutes'])('rejects the interval "%s"', async (interval) => {
      expect(await schedule(interval, 'now-11m')).toBe(0);
    });

    it.each(['later', '5', 'now', 'now+5m', '2020-01-01T00:00:00Z', 'now-soon'])(
      'rejects the lookback start "%s"',
      async (from) => {
        expect(await schedule('10m', from)).toBe(0);
      }
    );

    it.each(['proposed_interval', 'proposed_from'])(
      'rejects a schedule proposal with a blank %s',
      async (field) => {
        const result = await validProposal.evaluate!({
          output: {
            ...base,
            change_type: 'schedule',
            proposed_interval: '10m',
            proposed_from: 'now-11m',
            [field]: '  ',
          },
          metadata: { ruleType: 'query' },
        } as never);
        expect(result.score).toBe(0);
      }
    );

    it('accepts a schedule proposal only with both timing fields populated', async () => {
      const ok = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'schedule',
          proposed_interval: '10m',
          proposed_from: 'now-11m',
        },
        metadata: { ruleType: 'query' },
      } as never);
      expect(ok.score).toBe(1);

      // The patch is atomic, so one field alone is invalid.
      const half = await validProposal.evaluate!({
        output: { ...base, change_type: 'schedule', proposed_interval: '10m' },
        metadata: { ruleType: 'query' },
      } as never);
      expect(half.score).toBe(0);
      expect((half.metadata as { payloadValid: boolean }).payloadValid).toBe(false);
    });

    it('accepts a well-formed risk_score proposal', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'risk_score',
          proposed_risk_score: 21,
          proposed_severity: 'low',
        },
      } as never);
      expect(result.score).toBe(1);
    });

    it('rejects a risk_score proposal missing the score or the severity', async () => {
      const missingSeverity = await validProposal.evaluate!({
        output: { ...base, change_type: 'risk_score', proposed_risk_score: 21 },
      } as never);
      expect(missingSeverity.score).toBe(0);

      const missingScore = await validProposal.evaluate!({
        output: { ...base, change_type: 'risk_score', proposed_severity: 'low' },
      } as never);
      expect(missingScore.score).toBe(0);
    });

    it('rejects a risk_score proposal whose score is outside 0-100', async () => {
      for (const outOfRangeScore of [-1, 101, 21.5]) {
        const result = await validProposal.evaluate!({
          output: {
            ...base,
            change_type: 'risk_score',
            proposed_risk_score: outOfRangeScore,
            proposed_severity: 'low',
          },
        } as never);
        expect(result.score).toBe(0);
      }
    });

    it('rejects a risk_score proposal with a severity outside the vocabulary', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'risk_score',
          proposed_risk_score: 40,
          proposed_severity: 'urgent',
        },
      } as never);
      expect(result.score).toBe(0);
    });

    it('accepts a manual proposal whose payload is the summary alone', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'manual',
          summary: 'No stable field separates the scanner from the targeted behaviour',
        },
      } as never);
      expect(result.score).toBe(1);
    });

    it('rejects any branch that has no renderable summary', async () => {
      // review_tuning's gate opens only when structured_output.summary != null, so a
      // summary-less proposal of ANY change_type can never reach a decision.
      const noSummary = await validProposal.evaluate!({
        output: { ...base, summary: undefined },
      } as never);
      expect(noSummary.score).toBe(0);
      expect((noSummary.metadata as { summaryValid: boolean }).summaryValid).toBe(false);

      const blankSummary = await validProposal.evaluate!({
        output: { ...base, change_type: 'manual', summary: '   ' },
      } as never);
      expect(blankSummary.score).toBe(0);
    });

    it('rejects any branch missing one of the shared proposal-card fields', async () => {
      // Every oneOf branch's required list carries title/fp_pattern/reasoning/confidence
      // alongside summary — a blank card field is an invalid proposal on ANY change_type.
      for (const field of ['title', 'fp_pattern', 'reasoning', 'confidence'] as const) {
        const result = await validProposal.evaluate!({
          output: { ...base, [field]: undefined },
        } as never);
        expect(result.score).toBe(0);
        expect((result.metadata as { commonFieldsValid: boolean }).commonFieldsValid).toBe(false);

        const blank = await validProposal.evaluate!({
          output: { ...base, [field]: '   ' },
        } as never);
        expect(blank.score).toBe(0);
      }
    });

    it('rejects a confidence outside the low/medium/high vocabulary', async () => {
      for (const bad of ['certain', 'HIGH', 1]) {
        const result = await validProposal.evaluate!({
          output: { ...base, confidence: bad },
        } as never);
        expect(result.score).toBe(0);
      }
    });

    it('accepts every confidence in the low/medium/high vocabulary', async () => {
      for (const good of ['low', 'medium', 'high']) {
        const result = await validProposal.evaluate!({
          output: { ...base, confidence: good },
        } as never);
        expect(result.score).toBe(1);
      }
    });

    it('rejects a manual branch that drops the shared fields', async () => {
      const result = await validProposal.evaluate!({
        output: {
          ...base,
          change_type: 'manual',
          title: undefined,
          executionId: 'exec-5',
        },
      } as never);
      expect(result.score).toBe(0);
    });
  });

  describe('isAwaitingApproval', () => {
    // The review_tuning HITL gate reports `waiting_for_input`. A bare-string check for
    // 'waiting' alone silently never matched, so every run parked at the gate until the
    // next task's stale-cancel killed it and no fixture ever produced a score.
    it('recognises the waiting_for_input status the HITL gate actually emits', () => {
      expect(isAwaitingApproval(ExecutionStatus.WAITING_FOR_INPUT)).toBe(true);
    });

    it('also recognises the plain waiting status', () => {
      expect(isAwaitingApproval(ExecutionStatus.WAITING)).toBe(true);
    });

    it('does not auto-approve runs that are merely running or pending', () => {
      expect(isAwaitingApproval(ExecutionStatus.RUNNING)).toBe(false);
      expect(isAwaitingApproval(ExecutionStatus.PENDING)).toBe(false);
      expect(isAwaitingApproval(ExecutionStatus.WAITING_FOR_CHILD)).toBe(false);
    });

    it('does not auto-approve terminal runs', () => {
      expect(isAwaitingApproval(ExecutionStatus.COMPLETED)).toBe(false);
      expect(isAwaitingApproval(ExecutionStatus.CANCELLED)).toBe(false);
    });
  });

  describe('neverRan', () => {
    // `concurrency: max 1, drop` SKIPS a run scheduled into a non-drained backlog. Treating
    // that as a 0 reports an infrastructure collision as a model failure.
    it('flags runs the runtime dropped or cancelled', () => {
      expect(neverRan(ExecutionStatus.SKIPPED)).toBe(true);
      expect(neverRan(ExecutionStatus.CANCELLED)).toBe(true);
    });

    it('does not flag runs that genuinely executed', () => {
      expect(neverRan(ExecutionStatus.COMPLETED)).toBe(false);
      expect(neverRan(ExecutionStatus.FAILED)).toBe(false);
    });
  });
});

describe('validProposal with a malformed exception', () => {
  it.each([[[null]], ['process.name']])(
    'scores %j as invalid without throwing',
    async (entries) => {
      const result = await validProposal.evaluate!({
        output: { change_type: 'exception', exception_name: 'x', exception_entries: entries },
        metadata: { ruleType: 'query' },
      } as never);
      expect(result.score).toBe(0);
    }
  );
});
