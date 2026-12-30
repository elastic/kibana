/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getIndexPatternFromESQLQuery,
  getIndexPatternsFromESQLQuery,
  getSourceCommandFromESQLQuery,
  getSourceCommandQueryFromESQLQuery,
  getAnySourceCommandFromESQLQuery,
  getSourceTreeFromESQLQuery,
  flattenESQLSourceTree,
  type ESQLSourceTree,
} from './get_index_pattern_from_query';

describe('getIndexPatternFromESQLQuery', () => {
  it('should return the index pattern string from esql queries', () => {
    const idxPattern1 = getIndexPatternFromESQLQuery('FROM foo');
    expect(idxPattern1).toBe('foo');

    const idxPattern3 = getIndexPatternFromESQLQuery('from foo | project abc, def');
    expect(idxPattern3).toBe('foo');

    const idxPattern4 = getIndexPatternFromESQLQuery('from foo | project a | limit 2');
    expect(idxPattern4).toBe('foo');

    const idxPattern5 = getIndexPatternFromESQLQuery('from foo | limit 2');
    expect(idxPattern5).toBe('foo');

    const idxPattern6 = getIndexPatternFromESQLQuery('from foo-1,foo-2 | limit 2');
    expect(idxPattern6).toBe('foo-1,foo-2');

    const idxPattern7 = getIndexPatternFromESQLQuery('from foo-1, foo-2 | limit 2');
    expect(idxPattern7).toBe('foo-1,foo-2');

    const idxPattern8 = getIndexPatternFromESQLQuery('FROM foo-1,  foo-2');
    expect(idxPattern8).toBe('foo-1,foo-2');

    const idxPattern9 = getIndexPatternFromESQLQuery('FROM foo-1, foo-2 metadata _id');
    expect(idxPattern9).toBe('foo-1,foo-2');

    const idxPattern10 = getIndexPatternFromESQLQuery('FROM foo-1, remote_cluster:foo-2, foo-3');
    expect(idxPattern10).toBe('foo-1,remote_cluster:foo-2,foo-3');

    const idxPattern11 = getIndexPatternFromESQLQuery(
      'FROM foo-1, foo-2 | where event.reason like "*Disable: changed from [true] to [false]*"'
    );
    expect(idxPattern11).toBe('foo-1,foo-2');

    const idxPattern12 = getIndexPatternFromESQLQuery('FROM foo-1, foo-2 // from command used');
    expect(idxPattern12).toBe('foo-1,foo-2');

    const idxPattern13 = getIndexPatternFromESQLQuery('ROW a = 1, b = "two", c = null');
    expect(idxPattern13).toBe('');

    const idxPattern14 = getIndexPatternFromESQLQuery('TS tsdb');
    expect(idxPattern14).toBe('tsdb');

    const idxPattern15 = getIndexPatternFromESQLQuery('TS tsdb | STATS max(cpu) BY host');
    expect(idxPattern15).toBe('tsdb');

    const idxPattern16 = getIndexPatternFromESQLQuery(
      'TS pods | STATS load=avg(cpu), writes=max(rate(indexing_requests)) BY pod | SORT pod'
    );
    expect(idxPattern16).toBe('pods');

    const idxPattern17 = getIndexPatternFromESQLQuery('FROM "$foo%"');
    expect(idxPattern17).toBe('$foo%');

    const idxPattern18 = getIndexPatternFromESQLQuery('FROM """foo-{{mm-dd_yy}}"""');
    expect(idxPattern18).toBe('foo-{{mm-dd_yy}}');

    const idxPattern19 = getIndexPatternFromESQLQuery('FROM foo-1::data');
    expect(idxPattern19).toBe('foo-1::data');

    // subqueries
    const idxPattern20 = getIndexPatternFromESQLQuery(
      'FROM index1, (FROM index2, index3 | WHERE field >0)'
    );
    expect(idxPattern20).toBe('index1,index2,index3');

    const idxPattern21 = getIndexPatternFromESQLQuery(
      'TS index1, (FROM index2, index3 | WHERE field >0)'
    );
    expect(idxPattern21).toBe('index1,index2,index3');

    const idxPattern22 = getIndexPatternFromESQLQuery(
      'FROM index1, (FROM index2, index3 | WHERE field >0), (FROM index4, index3 | STATS BY field2)'
    );
    expect(idxPattern22).toBe('index1,index2,index3,index4');

    const idxPattern23 = getIndexPatternFromESQLQuery(
      'PROMQL index = kibana_sample_data_logstsdb step="5m" start=?_tstart end=?_tend avg(bytes)'
    );
    expect(idxPattern23).toBe('kibana_sample_data_logstsdb');
  });

  it('should return the targets of an EQL command, also in a subquery', () => {
    expect(
      getIndexPatternFromESQLQuery(
        'EQL logs-*, -logs-old "sequence [any where true] [any where true]" METADATA _id | KEEP a'
      )
    ).toBe('logs-*,-logs-old');
    expect(
      getIndexPatternFromESQLQuery('FROM index1, (EQL index2 "any where true" | KEEP a)')
    ).toBe('index1,index2');
  });
});

describe('getIndexPatternsFromESQLQuery', () => {
  it('should keep the index pattern and strip remote cluster prefixes in parallel', () => {
    expect(getIndexPatternsFromESQLQuery('FROM foo-1, remote_cluster:foo-2, foo-3')).toEqual({
      indexPattern: 'foo-1,remote_cluster:foo-2,foo-3',
      indexPatternWithoutRemoteClusterPrefix: 'foo-1,foo-2,foo-3',
    });
  });

  it('should preserve the :: selector when stripping the remote cluster prefix', () => {
    expect(getIndexPatternsFromESQLQuery('FROM logs-2024::data')).toEqual({
      indexPattern: 'logs-2024::data',
      indexPatternWithoutRemoteClusterPrefix: 'logs-2024::data',
    });

    expect(getIndexPatternsFromESQLQuery('FROM remote_cluster:logs-*::failures')).toEqual({
      indexPattern: 'remote_cluster:logs-*::failures',
      indexPatternWithoutRemoteClusterPrefix: 'logs-*::failures',
    });
  });

  it('should strip remote cluster prefixes from TS sources', () => {
    expect(getIndexPatternsFromESQLQuery('TS remote_cluster:metrics-*')).toEqual({
      indexPattern: 'remote_cluster:metrics-*',
      indexPatternWithoutRemoteClusterPrefix: 'metrics-*',
    });
  });

  it('should strip remote cluster prefixes from subquery sources', () => {
    expect(
      getIndexPatternsFromESQLQuery('FROM index1, (FROM cluster1:index2, index3 | WHERE field >0)')
    ).toEqual({
      indexPattern: 'index1,cluster1:index2,index3',
      indexPatternWithoutRemoteClusterPrefix: 'index1,index2,index3',
    });
  });

  it('should list direct sources before sources from immediate inline subqueries', () => {
    expect(getIndexPatternsFromESQLQuery('FROM (FROM index2, (FROM index3)), index1')).toEqual({
      indexPattern: 'index1,index2',
      indexPatternWithoutRemoteClusterPrefix: 'index1,index2',
    });
  });

  it('should leave quoted "cluster:index" blobs unchanged (no structured prefix)', () => {
    expect(getIndexPatternsFromESQLQuery('FROM "cluster1:idx1,cluster2:idx2"')).toEqual({
      indexPattern: 'cluster1:idx1,cluster2:idx2',
      indexPatternWithoutRemoteClusterPrefix: 'cluster1:idx1,cluster2:idx2',
    });
  });

  it('should return empty strings for queries without a source', () => {
    expect(getIndexPatternsFromESQLQuery('')).toEqual({
      indexPattern: '',
      indexPatternWithoutRemoteClusterPrefix: '',
    });
    expect(getIndexPatternsFromESQLQuery('ROW a = 1')).toEqual({
      indexPattern: '',
      indexPatternWithoutRemoteClusterPrefix: '',
    });
  });

  it('should resolve LET references to the indices of their bodies', () => {
    expect(
      getIndexPatternsFromESQLQuery(
        'LET base = (FROM logs-*, remote_cluster:metrics-*::data); LET selected = (FROM base | WHERE a > 1); LET unused = (FROM other); FROM selected, (FROM traces), index1'
      )
    ).toEqual({
      indexPattern: 'logs-*,remote_cluster:metrics-*::data,index1,traces',
      indexPatternWithoutRemoteClusterPrefix: 'logs-*,metrics-*::data,index1,traces',
    });
  });

  it('should return no index pattern for a LET without indices', () => {
    expect(getIndexPatternsFromESQLQuery('LET numbers = (ROW a = 1); FROM numbers')).toEqual({
      indexPattern: '',
      indexPatternWithoutRemoteClusterPrefix: '',
    });
  });
});

describe('getSourceCommandQueryFromESQLQuery', () => {
  it('drops the commands after FROM', () => {
    expect(
      getSourceCommandQueryFromESQLQuery('FROM logs-* | WHERE a > 1 | STATS count() BY host')
    ).toBe('FROM logs-*');
  });

  it('keeps TS and METADATA', () => {
    expect(getSourceCommandQueryFromESQLQuery('TS metrics-* | STATS avg(cpu)')).toBe(
      'TS metrics-*'
    );
    expect(getSourceCommandQueryFromESQLQuery('FROM logs-* METADATA _index | KEEP _index')).toBe(
      'FROM logs-* METADATA _index'
    );
  });

  it('leaves out SET headers, whose routing is passed separately', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'SET project_routing = "_alias:*"; FROM logs-* | STATS count()'
      )
    ).toBe('FROM logs-*');
  });

  it('reduces subqueries to their source command', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'FROM index1, (FROM index2 METADATA _id | WHERE a > 1 | KEEP a | LIMIT 10) | STATS count()'
      )
    ).toBe('FROM index1, (FROM index2 METADATA _id)');
  });

  it('reduces nested subqueries to their source command', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'FROM index1, (FROM index2, (FROM index3 | KEEP b) | DROP c) | LIMIT 5'
      )
    ).toBe('FROM index1, (FROM index2, (FROM index3))');
  });

  it('keeps only the LET bindings it reads, with their bodies reduced to the source command', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'SET project_routing = "_alias:*"; LET base = (FROM logs-* METADATA _id | KEEP a); LET selected = (FROM base | WHERE a > 1); LET unused = (FROM other); FROM selected, index1 | STATS count()'
      )
    ).toBe(
      'LET base = (FROM logs-* METADATA _id); LET selected = (FROM base); FROM selected, index1'
    );
  });

  it('keeps a LET read by a subquery', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'LET base = (FROM logs-* | KEEP a); FROM (FROM base | WHERE a > 1), index1'
      )
    ).toBe('LET base = (FROM logs-*); FROM (FROM base), index1');
  });

  it('keeps a LET declared after the LET that reads it', () => {
    const query = 'LET a = (FROM b); LET b = (FROM logs-*); FROM a';

    expect(getSourceCommandQueryFromESQLQuery(query)).toBe(query);
  });

  it('leaves out a LET read only after the source command', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'LET ids = (FROM a | KEEP id); FROM logs | WHERE id IN (FROM ids)'
      )
    ).toBe('FROM logs');
  });

  it('keeps shared LET dependencies compact', () => {
    const bindings = [
      'LET a0 = (FROM logs);',
      ...Array.from(
        { length: 12 },
        (_, index) => `LET a${index + 1} = (FROM a${index}, a${index});`
      ),
    ];
    const query = `${bindings.join(' ')} FROM a12`;

    expect(getSourceCommandQueryFromESQLQuery(query)).toBe(query);
  });

  it('uses the index parameter of a PROMQL query, as the ES|QL editor does', () => {
    const sourceQuery = getSourceCommandQueryFromESQLQuery(
      'PROMQL index=metrics-* step=1m start=?_tstart end=?_tend (avg(cpu_usage))'
    );

    expect(sourceQuery).toBe('FROM "metrics-*"');
    expect(getIndexPatternFromESQLQuery(sourceQuery)).toBe('metrics-*');
  });

  it('uses the names of a quoted PROMQL index list', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'PROMQL index="metrics-a","metrics-b" step=1m start=?_tstart end=?_tend (avg(cpu_usage))'
      )
    ).toBe('FROM "metrics-a,metrics-b"');
  });

  it('uses FROM over the EQL targets and METADATA, without running the EQL query', () => {
    expect(
      getSourceCommandQueryFromESQLQuery(
        'EQL logs-* "any where true" METADATA _index WITH { "size": 100 } | KEEP a'
      )
    ).toBe('FROM logs-* METADATA _index');
    expect(
      getSourceCommandQueryFromESQLQuery('FROM index1, (EQL index2 "any where true" | KEEP a)')
    ).toBe('FROM index1, (FROM index2)');
    expect(getSourceCommandQueryFromESQLQuery('EQL ')).toBe('');
  });

  it('returns an empty string without a FROM or TS command', () => {
    expect(getSourceCommandQueryFromESQLQuery('')).toBe('');
    expect(getSourceCommandQueryFromESQLQuery(undefined)).toBe('');
    expect(getSourceCommandQueryFromESQLQuery('ROW a = 1')).toBe('');
    expect(getSourceCommandQueryFromESQLQuery('FROM ')).toBe('');
    expect(getSourceCommandQueryFromESQLQuery('FROM | LIMIT 10')).toBe('');
    expect(
      getSourceCommandQueryFromESQLQuery(
        'PROMQL step=1m start=?_tstart end=?_tend (avg(cpu_usage))'
      )
    ).toBe('');
  });
});

describe('getSourceCommandFromESQLQuery', () => {
  it('should return FROM for FROM queries', () => {
    expect(getSourceCommandFromESQLQuery('FROM metrics-*')).toBe('FROM');
  });

  it('should return TS for TS queries', () => {
    expect(getSourceCommandFromESQLQuery('TS metrics-*')).toBe('TS');
  });

  it('should not return EQL, whose sources need its EQL query', () => {
    expect(getSourceCommandFromESQLQuery('EQL logs "any where true"')).toBe('');
  });

  it('should return an empty string for empty or missing input', () => {
    expect(getSourceCommandFromESQLQuery('')).toBe('');
    expect(getSourceCommandFromESQLQuery(undefined)).toBe('');
    expect(getSourceCommandFromESQLQuery('STATS count()')).toBe('');
  });

  it('should only match the provided source commands', () => {
    expect(getSourceCommandFromESQLQuery('FROM metrics-*', new Set(['PROMQL']))).toBe('');
    expect(
      getSourceCommandFromESQLQuery(
        'PROMQL index=metrics step=1m start=?_tstart end=?_tend (avg(cpu_usage))',
        new Set(['PROMQL'])
      )
    ).toBe('PROMQL');
  });

  it('should return FROM when the query starts with SET and then FROM', () => {
    expect(
      getSourceCommandFromESQLQuery(
        'SET unmapped_fields = "FAIL"; FROM kibana_sample_data_logstsdb'
      )
    ).toBe('FROM');
  });

  it('should return FROM when the query starts with a comment and then FROM', () => {
    expect(
      getSourceCommandFromESQLQuery(
        '// a comment before the query\nFROM kibana_sample_data_logstsdb'
      )
    ).toBe('FROM');
  });
});

describe('getAnySourceCommandFromESQLQuery', () => {
  it('should support all registered source commands', () => {
    expect(
      getAnySourceCommandFromESQLQuery(
        'PROMQL index=metrics step=1m start=?_tstart end=?_tend (avg(cpu_usage))'
      )
    ).toBe('PROMQL');
  });
});

describe('getSourceTreeFromESQLQuery', () => {
  const node = (
    sources: string[],
    subqueries: ESQLSourceTree[] = [],
    processingSubqueries: ESQLSourceTree[] = []
  ): ESQLSourceTree => ({ sources, subqueries, processingSubqueries });

  it('keeps the sources of each subquery, at any depth', () => {
    const tree = getSourceTreeFromESQLQuery(
      'FROM a, -a-old, (FROM b, (FROM c, -c-old | KEEP x) | KEEP y) | LIMIT 10'
    );
    expect(tree).toEqual(node(['a', '-a-old'], [node(['b'], [node(['c', '-c-old'])])]));
    expect(tree && flattenESQLSourceTree(tree)).toEqual(['a', '-a-old', 'b', 'c', '-c-old']);
  });

  it('reads TS sources and the PROMQL index, which defaults to metrics-*', () => {
    expect(getSourceTreeFromESQLQuery('TS metrics-a | STATS max(cpu)')).toEqual(
      node(['metrics-a'])
    );
    expect(
      getSourceTreeFromESQLQuery(
        'PROMQL index=metrics-a step=1m start=?_tstart end=?_tend (avg(cpu))'
      )
    ).toEqual(node(['metrics-a']));
    expect(
      getSourceTreeFromESQLQuery('PROMQL step=1m start=?_tstart end=?_tend (avg(cpu))')
    ).toEqual(node(['metrics-*']));
  });

  it('returns nothing without a source command', () => {
    expect(getSourceTreeFromESQLQuery('ROW a = 1')).toBeUndefined();
    expect(getSourceTreeFromESQLQuery('')).toBeUndefined();
  });

  it('keeps the subqueries of other commands apart, at any depth and in query order, and leaves their sources out of the flattened list', () => {
    const tree = getSourceTreeFromESQLQuery(
      'FROM logs-* | WHERE id IN (FROM allowed-*, -allowed-old | KEEP id) AND COALESCE(user IN (FROM users | WHERE team IN (FROM teams) | KEEP user), false)'
    );
    expect(tree).toEqual(
      node(
        ['logs-*'],
        [],
        [node(['allowed-*', '-allowed-old']), node(['users'], [], [node(['teams'])])]
      )
    );
    expect(tree && flattenESQLSourceTree(tree)).toEqual(['logs-*']);
  });

  it('reads the subqueries of other commands inside subqueries, LET bodies and FORK branches', () => {
    expect(
      getSourceTreeFromESQLQuery('FROM a, (FROM b | WHERE id IN (FROM c | KEEP id)) | LIMIT 10')
    ).toEqual(node(['a'], [node(['b'], [], [node(['c'])])]));
    expect(
      getSourceTreeFromESQLQuery(
        'LET base = (FROM logs-* | WHERE id IN (FROM allowed-* | KEEP id)); FROM base | WHERE user IN (FROM base | KEEP user)'
      )
    ).toEqual(
      node(
        [],
        [node(['logs-*'], [], [node(['allowed-*'])])],
        [node([], [node(['logs-*'], [], [node(['allowed-*'])])])]
      )
    );
    expect(
      getSourceTreeFromESQLQuery(
        'FROM logs-* | FORK (WHERE id IN (FROM a | KEEP id)) (WHERE id IN (FROM b | KEEP id))'
      )
    ).toEqual(node(['logs-*'], [], [node(['a']), node(['b'])]));
  });

  it('reads a LET binding as a subquery with the sources of its body', () => {
    const tree = getSourceTreeFromESQLQuery(
      'LET base = (FROM logs-*, -logs-old | WHERE a > 1); FROM base, metrics-* | LIMIT 10'
    );
    expect(tree).toEqual(node(['metrics-*'], [node(['logs-*', '-logs-old'])]));
    expect(tree && flattenESQLSourceTree(tree)).toEqual(['metrics-*', 'logs-*', '-logs-old']);
  });

  it('shares the tree of a binding read more than once', () => {
    const tree = getSourceTreeFromESQLQuery(
      'LET a = (FROM logs-*); LET b = (FROM a, metrics-*); FROM a, b'
    );
    expect(tree?.subqueries[1].subqueries[0]).toBe(tree?.subqueries[0]);
    expect(tree && flattenESQLSourceTree(tree)).toEqual(['logs-*', 'metrics-*']);
  });

  it('reads only bindings declared before, and only by an unqualified name', () => {
    expect(getSourceTreeFromESQLQuery('LET a = (FROM b); LET b = (FROM logs-*); FROM a')).toEqual(
      node([], [node([], [node([])])])
    );
    expect(getSourceTreeFromESQLQuery('LET a = (FROM logs-*); FROM remote:a')).toEqual(
      node(['remote:a'])
    );
  });

  it('reads each source of a quoted list', () => {
    expect(
      getSourceTreeFromESQLQuery('FROM "cluster1:idx1, cluster2:idx2", "logs-*,-logs-old"')
    ).toEqual(node(['cluster1:idx1', 'cluster2:idx2', 'logs-*', '-logs-old']));
  });

  it('reads the sources of an EQL command, also in a subquery', () => {
    expect(
      getSourceTreeFromESQLQuery('EQL logs-*, -logs-old "any where true" METADATA _id | KEEP a')
    ).toEqual(node(['logs-*', '-logs-old']));
    expect(
      getSourceTreeFromESQLQuery('FROM index1, (EQL index2 "any where true" | KEEP a)')
    ).toEqual(node(['index1'], [node(['index2'])]));
  });

  it('reads a LET chain as long as the query allows', () => {
    const bindings = Array.from({ length: 2000 }, (_, i) => `LET b${i + 1} = (FROM b${i});`).join(
      ' '
    );
    const tree = getSourceTreeFromESQLQuery(`LET b0 = (FROM logs-*); ${bindings} FROM b2000`);
    expect(tree && flattenESQLSourceTree(tree)).toEqual(['logs-*']);
  });
});
