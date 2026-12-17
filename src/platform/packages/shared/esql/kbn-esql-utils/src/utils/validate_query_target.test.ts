/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { checkQuerySources, validateQueryTarget } from './validate_query_target';

describe('validateQueryTarget', () => {
  it('accepts a query that reads the target verbatim', () => {
    expect(
      validateQueryTarget({
        query: 'FROM logs*,-logstash*,filebeat-* | STATS count = COUNT(*)',
        target: 'logs*,-logstash*,filebeat-*',
      })
    ).toBeUndefined();
  });

  it('accepts a quoted source and a subset of the target', () => {
    expect(
      validateQueryTarget({ query: 'FROM "logs-*" | LIMIT 10', target: 'logs-*,metrics-*' })
    ).toBeUndefined();
  });

  it('rejects a source outside the target (EX-8)', () => {
    const error = validateQueryTarget({ query: 'FROM logz-* | LIMIT 10', target: 'logs-*' });
    expect(error).toContain('"logz-*"');
    expect(error).toContain('exactly "logs-*"');
  });

  it('accepts a filter subquery over the target only', () => {
    expect(
      validateQueryTarget({
        query: 'FROM logs-* | WHERE id IN (FROM logs-* | WHERE x > 1 | KEEP id) | LIMIT 10',
        target: 'logs-*',
      })
    ).toBeUndefined();
    expect(
      validateQueryTarget({
        query: 'FROM logs-* | WHERE id IN (FROM invented-* | KEEP id) | LIMIT 10',
        target: 'logs-*',
      })
    ).toContain('A filter subquery such as "WHERE … IN (FROM …)" reads "invented-*"');
  });

  it('checks the sources of an EQL command, also in a subquery', () => {
    expect(
      validateQueryTarget({ query: 'EQL logs-* "any where true"', target: 'logs-*' })
    ).toBeUndefined();
    expect(
      validateQueryTarget({ query: 'EQL invented-* "any where true"', target: 'logs-*' })
    ).toContain('reads from "invented-*"');
    expect(
      validateQueryTarget({
        query: 'FROM logs-*, (EQL invented-* "any where true") | LIMIT 10',
        target: 'logs-*',
      })
    ).toContain('reads from "invented-*"');
  });

  it('rejects a query that drops an exclusion', () => {
    const error = validateQueryTarget({
      query: 'FROM logs*,filebeat-* | LIMIT 10',
      target: 'logs*,-logstash*,filebeat-*',
    });
    expect(error).toContain('drops the exclusion "-logstash*"');
  });

  it('keeps a cluster prefix as part of the source name', () => {
    expect(
      validateQueryTarget({ query: 'FROM logs-* | LIMIT 1', target: 'remote:logs-*' })
    ).toContain('"logs-*"');
    expect(
      validateQueryTarget({ query: 'FROM remote:logs-* | LIMIT 1', target: 'remote:logs-*' })
    ).toBeUndefined();
  });

  it('ignores sourceless queries', () => {
    expect(validateQueryTarget({ query: 'ROW a = 1', target: 'logs-*' })).toBeUndefined();
  });

  it('rejects a changed source command when one is pinned (EX-8)', () => {
    const error = validateQueryTarget({
      query: 'FROM metrics-* | STATS max = MAX(cpu)',
      target: 'metrics-*',
      sourceCommand: 'TS',
    });
    expect(error).toContain('starts with FROM');
    expect(error).toContain('TS source command');
  });

  it('rejects an EQL query when another source command is pinned, unlike a sourceless one', () => {
    const error = validateQueryTarget({
      query: 'EQL logs-* "any where true"',
      target: 'logs-*',
      sourceCommand: 'FROM',
    });
    expect(error).toContain('starts with EQL');
    expect(error).toContain('FROM source command');
    expect(
      checkQuerySources({
        query: 'EQL logs-* "any where true"',
        target: 'logs-*',
        referenceQuery: 'FROM logs-* | LIMIT 10',
        sourceCommand: 'FROM',
      })
    ).toEqual({ status: 'invalid', error: expect.stringContaining('starts with EQL') });
    expect(
      validateQueryTarget({ query: 'ROW a = 1', target: 'logs-*', sourceCommand: 'FROM' })
    ).toBeUndefined();
  });

  it('accepts the pinned source command', () => {
    expect(
      validateQueryTarget({
        query: 'TS metrics-* | STATS max = MAX(cpu)',
        target: 'metrics-*',
        sourceCommand: 'TS',
      })
    ).toBeUndefined();
  });

  it('rejects a dropped project routing when one is pinned', () => {
    const error = validateQueryTarget({
      query: 'FROM logs-* | LIMIT 10',
      target: 'logs-*',
      projectRouting: '_alias:*',
    });
    expect(error).toContain('SET project_routing = "_alias:*"');
  });

  it('accepts a kept project routing', () => {
    expect(
      validateQueryTarget({
        query: 'SET project_routing = "_alias:*"; FROM logs-* | LIMIT 10',
        target: 'logs-*',
        projectRouting: '_alias:*',
      })
    ).toBeUndefined();
  });

  it('accepts a subset of the target by default, but not when all sources are required', () => {
    const query = 'FROM logs-* | LIMIT 10';
    expect(validateQueryTarget({ query, target: 'logs-*,metrics-*' })).toBeUndefined();
    expect(
      validateQueryTarget({ query, target: 'logs-*,metrics-*', requireAllSources: true })
    ).toContain('no longer reads "metrics-*"');
  });

  it('accepts the whole target when all sources are required, in any order', () => {
    expect(
      validateQueryTarget({
        query: 'FROM metrics-*, logs-*,-logs-old | LIMIT 10',
        target: 'logs-*,-logs-old,metrics-*',
        requireAllSources: true,
      })
    ).toBeUndefined();
  });

  it('counts the sources of nested subqueries', () => {
    const error = validateQueryTarget({
      query: 'FROM a, (FROM b, (FROM d | KEEP x) | KEEP y) | LIMIT 10',
      target: 'a,b,c',
    });
    expect(error).toContain('reads from "d"');
  });

  it('treats a PROMQL query without an index as reading metrics-*', () => {
    const query = 'PROMQL step=1m start=?_tstart end=?_tend (avg(cpu))';
    expect(validateQueryTarget({ query, target: 'metrics-app-*' })).toContain(
      'reads from "metrics-*"'
    );
    expect(validateQueryTarget({ query, target: 'metrics-*' })).toBeUndefined();
  });

  it('reads the sources of the LET bindings the query reads', () => {
    const query = 'LET base = (FROM logs-*); FROM base | LIMIT 10';
    expect(validateQueryTarget({ query, target: 'logs-*' })).toBeUndefined();
    expect(validateQueryTarget({ query, target: 'metrics-*' })).toContain('reads from "logs-*"');
  });

  it('reads a quoted list as its sources, like the target', () => {
    expect(
      validateQueryTarget({
        query: 'FROM "cluster1:idx1,cluster2:idx2" | LIMIT 10',
        target: 'cluster1:idx1,cluster2:idx2',
        requireAllSources: true,
      })
    ).toBeUndefined();
  });

  it('rejects an added project routing when none is pinned', () => {
    const query = 'SET project_routing = "_alias:*"; FROM logs-* | LIMIT 10';
    expect(validateQueryTarget({ query, target: 'logs-*', projectRouting: null })).toContain(
      'must not set project_routing'
    );
    expect(
      validateQueryTarget({
        query: 'FROM logs-* | LIMIT 10',
        target: 'logs-*',
        projectRouting: null,
      })
    ).toBeUndefined();
    expect(validateQueryTarget({ query, target: 'logs-*' })).toBeUndefined();
  });
});

describe('checkQuerySources', () => {
  const availableSources = [
    'logs-jan',
    'logs-feb',
    'metrics-system.cpu-default',
    'metrics-system.memory-default',
  ];

  it('keeps a query that reads the target, in any order', () => {
    expect(
      checkQuerySources({
        query: 'FROM logs-feb, logs-jan | LIMIT 10',
        target: 'logs-jan,logs-feb',
        availableSources,
      })
    ).toEqual({ status: 'kept' });
  });

  it('accepts a switch to sources that exist, written as is', () => {
    expect(
      checkQuerySources({ query: 'FROM logs-feb | LIMIT 10', target: 'logs-jan', availableSources })
    ).toEqual({ status: 'switched', target: 'logs-feb' });
    expect(
      checkQuerySources({
        query: 'FROM metrics-system.* | STATS max(cpu)',
        target: 'logs-jan',
        availableSources,
      })
    ).toEqual({ status: 'switched', target: 'metrics-system.*' });
  });

  it('accepts a switch that only adds an exclusion', () => {
    expect(
      checkQuerySources({
        query: 'FROM logs-*,-logs-feb | LIMIT 10',
        target: 'logs-*',
        availableSources,
      })
    ).toEqual({ status: 'switched', target: 'logs-*,-logs-feb' });
  });

  it.each([
    ['part of the target', 'FROM logs-jan | WHERE x == 1', 'logs-jan,logs-feb'],
    [
      'part of the target without its exclusion',
      'FROM logs-* | LIMIT 10',
      'logs-*,metrics-*,-logs-feb',
    ],
    [
      'part of the target with a new exclusion',
      'FROM logs-*,-logs-feb | LIMIT 10',
      'logs-*,metrics-*',
    ],
  ])('rejects a query that reads %s and no new source', (_, query, target) => {
    expect(checkQuerySources({ query, target, availableSources })).toEqual({
      status: 'invalid',
      error: expect.stringContaining(`must read from exactly "${target}"`),
    });
  });

  it('rejects a switch that drops an exclusion of a source it keeps', () => {
    expect(
      checkQuerySources({
        query: 'FROM logs-*, metrics-system.* | LIMIT 10',
        target: 'logs-*,-logs-feb',
        availableSources,
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('drops the exclusion "-logs-feb"'),
    });
    expect(
      checkQuerySources({
        query: 'FROM metrics-system.* | LIMIT 10',
        target: 'logs-*,-logs-feb',
        availableSources,
      })
    ).toEqual({ status: 'switched', target: 'metrics-system.*' });
  });

  it('checks only the added sources against the list, which has no remote names', () => {
    expect(
      checkQuerySources({
        query: 'FROM remote:logs-*, logs-feb | LIMIT 10',
        target: 'remote:logs-*',
        availableSources,
      })
    ).toEqual({ status: 'switched', target: 'remote:logs-*,logs-feb' });
    expect(
      checkQuerySources({
        query: 'FROM remote:metrics-* | LIMIT 10',
        target: 'logs-jan',
        availableSources,
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('"remote:metrics-*" matches no source'),
    });
  });

  describe('with a source that reads only part of a pattern', () => {
    const names = [
      'logs-errors-default',
      'logs-nginx.access-default',
      'logs-test-1',
      'metrics-system.cpu-default',
    ];
    const allowSwitch = () => true;

    it.each([
      ['one of the names it reads', 'FROM logs-errors-default | LIMIT 10'],
      ['a narrower pattern', 'FROM logs-nginx.* | LIMIT 10'],
      ['a narrower source next to it', 'FROM logs-*, logs-errors-default | LIMIT 10'],
    ])('rejects %s as a narrowing, even when the request names it', (_, query) => {
      expect(
        checkQuerySources({ query, target: 'logs-*', availableSources: names, allowSwitch })
      ).toEqual({
        status: 'invalid',
        error: expect.stringContaining('Narrow the results with a WHERE clause'),
      });
    });

    it('accepts a switch to data the target does not read', () => {
      expect(
        checkQuerySources({
          query: 'FROM logs-test-1 | LIMIT 10',
          target: 'logs-*,-logs-test*',
          availableSources: names,
          allowSwitch,
        })
      ).toEqual({ status: 'switched', target: 'logs-test-1' });
      expect(
        checkQuerySources({
          query: 'FROM logs-*::failures | LIMIT 10',
          target: 'logs-*',
          availableSources: names,
          allowSwitch,
        })
      ).toEqual({ status: 'switched', target: 'logs-*::failures' });
    });
  });

  it('rejects sources that match nothing, with a generic message', () => {
    const check = checkQuerySources({
      query: 'FROM mtrics-* | LIMIT 10',
      target: 'logs-jan',
      availableSources,
    });
    expect(check).toEqual({
      status: 'invalid',
      error:
        '"mtrics-*" matches no source. Read only sources from the list of available sources, or keep reading "logs-jan".',
    });
  });

  it('rejects dropping only an exclusion of the target', () => {
    const check = checkQuerySources({
      query: 'FROM logs-* | LIMIT 10',
      target: 'logs-*,-logs-feb',
      availableSources,
    });
    expect(check).toEqual({
      status: 'invalid',
      error: expect.stringContaining('drops the exclusion "-logs-feb"'),
    });
  });

  it('requires exactly the target without a list of available sources', () => {
    expect(checkQuerySources({ query: 'FROM logs-feb | LIMIT 10', target: 'logs-jan' })).toEqual({
      status: 'invalid',
      error: expect.stringContaining('reads from "logs-feb"'),
    });
  });

  it('keeps the source command and project routing rules on a switch', () => {
    expect(
      checkQuerySources({
        query: 'FROM logs-feb | LIMIT 10',
        target: 'logs-jan',
        availableSources,
        sourceCommand: 'TS',
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('TS source command'),
    });
    expect(
      checkQuerySources({
        query: 'SET project_routing = "_alias:*"; FROM logs-feb | LIMIT 10',
        target: 'logs-jan',
        availableSources,
        projectRouting: null,
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('must not set project_routing'),
    });
  });

  it('rejects a query that drops the pinned routing', () => {
    expect(
      checkQuerySources({
        query: 'FROM logs-jan | LIMIT 10',
        target: 'logs-jan',
        projectRouting: '_alias:*',
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('SET project_routing = "_alias:*"'),
    });
  });

  it('rejects a switch the request does not ask for', () => {
    const allowSwitch = jest.fn().mockReturnValue(false);
    expect(
      checkQuerySources({
        query: 'FROM logs-feb | LIMIT 10',
        target: 'logs-jan',
        availableSources,
        allowSwitch,
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('does not ask for other data'),
    });
    expect(allowSwitch).toHaveBeenCalledWith('logs-feb');
  });

  it('accepts a switch the request asks for', () => {
    expect(
      checkQuerySources({
        query: 'FROM logs-feb | LIMIT 10',
        target: 'logs-jan',
        availableSources,
        allowSwitch: () => true,
      })
    ).toEqual({ status: 'switched', target: 'logs-feb' });
  });

  it('rejects an exclusion moved out of the subquery it constrains', () => {
    const check = checkQuerySources({
      query: 'FROM metrics-*,-logs-test*, (FROM logs-*) | LIMIT 10',
      target: 'metrics-*,logs-*,-logs-test*',
      referenceQuery: 'FROM metrics-*, (FROM logs-*,-logs-test*) | LIMIT 10',
    });
    expect(check).toEqual({
      status: 'invalid',
      error: expect.stringContaining('moves sources or exclusions'),
    });
    expect(check.status === 'invalid' && check.error).toContain(
      '"FROM metrics-*, (FROM logs-*, -logs-test*)"'
    );
  });

  it('keeps a query that reorders sources within the same places', () => {
    expect(
      checkQuerySources({
        query: 'FROM (FROM -logs-test*, logs-*), metrics-* | STATS c = COUNT(*)',
        target: 'metrics-*,logs-*,-logs-test*',
        referenceQuery: 'FROM metrics-*, (FROM logs-*,-logs-test*) | LIMIT 10',
      })
    ).toEqual({ status: 'kept' });
  });

  it('rejects an exclusion moved to another branch with the same sources', () => {
    expect(
      checkQuerySources({
        query:
          'FROM (FROM logs-* | WHERE env == "prod"), (FROM logs-*,-logs-test* | WHERE env == "dev") | LIMIT 10',
        target: 'logs-*,-logs-test*',
        referenceQuery:
          'FROM (FROM logs-*,-logs-test* | WHERE env == "prod"), (FROM logs-* | WHERE env == "dev") | LIMIT 10',
      })
    ).toEqual({ status: 'invalid', error: expect.stringContaining('moves sources or exclusions') });
  });

  it('rejects reordered or dropped subqueries', () => {
    const referenceQuery = 'FROM (FROM a | WHERE x > 1), (FROM b | WHERE y > 1) | LIMIT 10';
    expect(
      checkQuerySources({
        query: 'FROM (FROM b | WHERE y > 1), (FROM a | WHERE x > 1) | LIMIT 10',
        target: 'a,b',
        referenceQuery,
      })
    ).toEqual({ status: 'invalid', error: expect.stringContaining('reorders the subqueries') });
    expect(
      checkQuerySources({
        query: 'FROM (FROM a | WHERE x > 1) | LIMIT 10',
        target: 'a',
        referenceQuery: 'FROM (FROM a | WHERE x > 1), (FROM a | WHERE x < 0) | LIMIT 10',
      })
    ).toEqual({ status: 'invalid', error: expect.stringContaining('moves sources or exclusions') });
  });

  describe('with filter subqueries', () => {
    const allowed = 'id IN (FROM allowed-*, -allowed-old | KEEP id)';
    const referenceQuery = `FROM logs-*, -logs-test* | WHERE ${allowed}`;
    const target = 'logs-*,-logs-test*';
    const check = (query: string) => checkQuerySources({ query, target, referenceQuery });

    it.each([
      [
        'adds one over the target',
        `FROM logs-*, -logs-test* | WHERE ${allowed} AND host IN (FROM logs-*, -logs-test* | WHERE level == "error" | KEEP host)`,
      ],
      ['removes one', 'FROM logs-*, -logs-test* | STATS c = COUNT(*)'],
      [
        'keeps one, with its sources reordered',
        'FROM logs-*, -logs-test* | WHERE id IN (FROM -allowed-old, allowed-* | KEEP id) | LIMIT 5',
      ],
      [
        'moves one to another command',
        `FROM logs-*, -logs-test* | STATS c = COUNT(*) BY id | WHERE ${allowed}`,
      ],
    ])('keeps a query that %s', (_, query) => {
      expect(check(query)).toEqual({ status: 'kept' });
    });

    it.each([
      ['changes the source of one', 'id IN (FROM other-*, -allowed-old | KEEP id)', '"other-*"'],
      ['drops an exclusion in one', 'id IN (FROM allowed-* | KEEP id)', '"allowed-*"'],
      [
        'adds one over the target without its exclusion',
        `${allowed} AND host IN (FROM logs-* | KEEP host)`,
        '"logs-*"',
      ],
    ])('rejects a query that %s', (_, condition, source) => {
      expect(check(`FROM logs-*, -logs-test* | WHERE ${condition}`)).toEqual({
        status: 'invalid',
        error: expect.stringContaining(
          `A filter subquery such as "WHERE … IN (FROM …)" reads ${source}`
        ),
      });
    });

    it('rejects a query that reads the sources of a filter subquery as rows', () => {
      expect(check('FROM logs-*, -logs-test*, allowed-*, -allowed-old | LIMIT 10')).toEqual({
        status: 'invalid',
        error: expect.stringContaining('reads from "allowed-*", "-allowed-old"'),
      });
    });

    it('accepts the filter subqueries of the reference query in a switch', () => {
      expect(
        checkQuerySources({
          query: `FROM logs-feb | WHERE ${allowed}`,
          target: 'logs-jan',
          referenceQuery: `FROM logs-jan | WHERE ${allowed}`,
          availableSources: ['logs-jan', 'logs-feb'],
        })
      ).toEqual({ status: 'switched', target: 'logs-feb' });
    });
  });

  it('rejects a changed source in a nested subquery', () => {
    expect(
      checkQuerySources({
        query: 'FROM a, (FROM b, (FROM d | KEEP x) | KEEP y) | LIMIT 10',
        target: 'a,b,c',
        referenceQuery: 'FROM a, (FROM b, (FROM c | KEEP x) | KEEP y) | LIMIT 10',
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('reads from "d"'),
    });
  });

  it('checks a PROMQL query without an index against the default pattern', () => {
    expect(
      checkQuerySources({
        query: 'PROMQL step=1m start=?_tstart end=?_tend (rate(requests[5m]))',
        target: 'metrics-app-*',
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('reads from "metrics-*"'),
    });
  });

  it('matches generated wildcard patterns without backtracking', () => {
    const names = Array.from({ length: 5000 }, (_, i) => `${'a'.repeat(200)}${i}`);
    const pattern = `${'a*'.repeat(20)}b`;
    expect(
      checkQuerySources({
        query: `FROM ${pattern} | LIMIT 10`,
        target: 'logs-jan',
        availableSources: names,
      })
    ).toEqual({
      status: 'invalid',
      error: expect.stringContaining('matches no source'),
    });
  });

  it('keeps the sources of a LET binding in the binding', () => {
    const referenceQuery = 'LET base = (FROM logs-*, -logs-old); FROM base, metrics-* | LIMIT 10';
    const target = 'metrics-*,logs-*,-logs-old';
    expect(
      checkQuerySources({
        query: 'LET base = (FROM -logs-old, logs-*); FROM metrics-*, base | STATS c = COUNT(*)',
        target,
        referenceQuery,
      })
    ).toEqual({ status: 'kept' });
    expect(
      checkQuerySources({
        query: 'FROM logs-*, -logs-old, metrics-* | LIMIT 10',
        target,
        referenceQuery,
      })
    ).toEqual({ status: 'invalid', error: expect.stringContaining('moves sources or exclusions') });
  });

  it('keeps an unchanged query that reads a quoted list', () => {
    const query = 'FROM "cluster1:idx1,cluster2:idx2" | LIMIT 10';
    expect(
      checkQuerySources({
        query,
        target: 'cluster1:idx1,cluster2:idx2',
        referenceQuery: query,
        availableSources,
      })
    ).toEqual({ status: 'kept' });
  });

  it('compares queries with a LET chain as long as the query allows', () => {
    const bindings = Array.from(
      { length: 2000 },
      (_, i) => `LET b${i + 1} = (FROM b${i}, b${i});`
    ).join(' ');
    const query = `LET b0 = (FROM logs-*); ${bindings} FROM b2000 | LIMIT 10`;
    expect(checkQuerySources({ query, target: 'logs-*', referenceQuery: query })).toEqual({
      status: 'kept',
    });
  });

  it('has nothing to compare for a sourceless query', () => {
    expect(checkQuerySources({ query: 'ROW a = 1', target: 'logs-jan', availableSources })).toEqual(
      {
        status: 'kept',
      }
    );
  });
});
