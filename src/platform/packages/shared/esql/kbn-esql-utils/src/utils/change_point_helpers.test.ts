/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import {
  hasChangePointCommand,
  getChangePointOutputColumnNames,
  getChangePointSeriesColumns,
  getChangePointByColumns,
  getChangePointTableColumns,
  buildChangePointLineDataQuery,
  narrowChangePointEsqlToEntity,
  appendEntityFiltersToChangePointLineEsql,
  formatEsqlEntityPredicate,
  formatEsqlIdentifier,
  formatEsqlLiteral,
} from './change_point_helpers';

describe('hasChangePointCommand', () => {
  it('should return false for undefined or empty esql', () => {
    expect(hasChangePointCommand(undefined)).toBe(false);
    expect(hasChangePointCommand('')).toBe(false);
  });

  it('should return false when query has no CHANGE_POINT command', () => {
    expect(hasChangePointCommand('FROM index | STATS count = COUNT(*)')).toBe(false);
    expect(hasChangePointCommand('FROM index | WHERE field > 0')).toBe(false);
  });

  it('should return true when query contains CHANGE_POINT command', () => {
    expect(hasChangePointCommand('FROM a | CHANGE_POINT value')).toBe(true);
    expect(hasChangePointCommand('FROM a | CHANGE_POINT value ON key')).toBe(true);
    expect(
      hasChangePointCommand(
        'FROM a | STATS count = COUNT(*) BY bucket | CHANGE_POINT count ON bucket'
      )
    ).toBe(true);
  });

  it('should return false when CHANGE_POINT only appears inside FORK branches', () => {
    const forkQuery = `FROM gallery-*
| FORK
  ( WHERE referer == "http://domainsigma.com" | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | SORT bucket | CHANGE_POINT avg_bytes ON bucket )
  ( WHERE referer == "https://www.google.com/" | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | SORT bucket | CHANGE_POINT avg_bytes ON bucket )
| WHERE type IS NOT NULL
| KEEP provider, bucket, avg_bytes, type, pvalue`;
    expect(hasChangePointCommand(forkQuery)).toBe(false);
  });

  it('should return true when CHANGE_POINT is a top-level command after FORK', () => {
    const mixedQuery = `FROM gallery-*
| FORK
  ( WHERE referer == "http://domainsigma.com" | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | SORT bucket )
| CHANGE_POINT avg_bytes ON bucket`;
    expect(hasChangePointCommand(mixedQuery)).toBe(true);
  });
});

describe('getChangePointOutputColumnNames', () => {
  it('should return undefined for undefined or when no CHANGE_POINT command', () => {
    expect(getChangePointOutputColumnNames(undefined)).toBeUndefined();
    expect(getChangePointOutputColumnNames('FROM index')).toBeUndefined();
  });

  it('should return default type and pvalue column names when AS is not used', () => {
    const result = getChangePointOutputColumnNames('FROM a | CHANGE_POINT value');
    expect(result).toEqual({ typeColumn: 'type', pvalueColumn: 'pvalue' });
  });

  it('should return custom column names when AS type_name, pvalue_name is used', () => {
    const result = getChangePointOutputColumnNames(
      'FROM a | CHANGE_POINT value AS change_type, p_value'
    );
    expect(result?.typeColumn).toBe('change_type');
    expect(result?.pvalueColumn).toBe('p_value');
  });

  it('follows RENAME commands after CHANGE_POINT', () => {
    expect(
      getChangePointOutputColumnNames(
        'FROM a | CHANGE_POINT value | RENAME type AS change_type, pvalue AS p'
      )
    ).toEqual({ typeColumn: 'change_type', pvalueColumn: 'p' });
  });

  it('follows separate RENAME commands in pipeline order', () => {
    expect(
      getChangePointOutputColumnNames(
        'FROM a | CHANGE_POINT value | RENAME type AS a | RENAME a AS b'
      )
    ).toEqual({ typeColumn: 'b', pvalueColumn: 'pvalue' });
  });

  it('chains pairs left to right within one RENAME command', () => {
    expect(
      getChangePointOutputColumnNames('FROM a | CHANGE_POINT value | RENAME type AS a, a AS b')
    ).toEqual({ typeColumn: 'b', pvalueColumn: 'pvalue' });
  });

  it('follows a swap through a temporary name', () => {
    expect(
      getChangePointOutputColumnNames(
        'FROM a | CHANGE_POINT value | RENAME type AS tmp, pvalue AS type, tmp AS pvalue'
      )
    ).toEqual({ typeColumn: 'pvalue', pvalueColumn: 'type' });
  });

  it('ignores RENAME commands before CHANGE_POINT', () => {
    expect(
      getChangePointOutputColumnNames('FROM a | RENAME type AS other | CHANGE_POINT value')
    ).toEqual({ typeColumn: 'type', pvalueColumn: 'pvalue' });
  });

  it('supports assignment syntax and renames of inline CHANGE_POINT aliases', () => {
    expect(
      getChangePointOutputColumnNames(
        'FROM a | CHANGE_POINT value AS t, p | RENAME change_type = t, p AS change_pvalue'
      )
    ).toEqual({ typeColumn: 'change_type', pvalueColumn: 'change_pvalue' });
  });

  it('returns dotted and quoted renamed names as result column names', () => {
    expect(
      getChangePointOutputColumnNames(
        'FROM a | CHANGE_POINT value | RENAME type AS change.type, pvalue AS `change pvalue`'
      )
    ).toEqual({ typeColumn: 'change.type', pvalueColumn: 'change pvalue' });
    expect(
      getChangePointOutputColumnNames(
        'FROM a | CHANGE_POINT value | RENAME type AS `change.type` | RENAME `change.type` AS t'
      )
    ).toEqual({ typeColumn: 't', pvalueColumn: 'pvalue' });
  });

  it('returns undefined for invalid ES|QL without a CHANGE_POINT command', () => {
    expect(getChangePointOutputColumnNames('FROM a | RENAME')).toBeUndefined();
  });
});

describe('getChangePointSeriesColumns', () => {
  it('returns value and time columns for a simple pipeline', () => {
    expect(
      getChangePointSeriesColumns('FROM a | STATS c = COUNT(*) BY b | CHANGE_POINT c ON b AS t, pv')
    ).toEqual({ valueColumn: 'c', timeColumn: 'b' });
  });

  it('defaults time column to @timestamp when ON is omitted', () => {
    expect(getChangePointSeriesColumns('FROM a | CHANGE_POINT value')).toEqual({
      valueColumn: 'value',
      timeColumn: '@timestamp',
    });
  });

  it('returns undefined when CHANGE_POINT only appears inside FORK branches', () => {
    const forkQuery = `FROM gallery-*
| FORK
  ( WHERE referer == "http://a.com" | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket )
| WHERE type IS NOT NULL`;
    expect(getChangePointSeriesColumns(forkQuery)).toBeUndefined();
  });
});

describe('getChangePointByColumns', () => {
  it('returns undefined when there is no CHANGE_POINT BY', () => {
    expect(getChangePointByColumns(undefined)).toBeUndefined();
    expect(
      getChangePointByColumns(
        'FROM idx | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket'
      )
    ).toBeUndefined();
  });

  it('returns BY columns from the query', () => {
    expect(
      getChangePointByColumns(
        'FROM idx | STATS avg_bytes = AVG(bytes) BY host, bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket BY host'
      )
    ).toEqual(['host']);
    expect(
      getChangePointByColumns(
        'FROM idx | STATS avg_bytes = AVG(bytes) BY host, service, bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket BY host, service'
      )
    ).toEqual(['host', 'service']);
  });
});

describe('getChangePointTableColumns', () => {
  const statsByHost =
    'FROM idx | STATS avg_bytes = AVG(bytes) BY host, service, bucket = BUCKET(@timestamp, 1 day)';

  it('returns type, Summary, and pvalue when the query has no split', () => {
    expect(
      getChangePointTableColumns(
        'FROM idx | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket',
        '_source'
      )
    ).toEqual(['type', '_source', 'pvalue']);
  });

  it('puts BY columns first', () => {
    expect(
      getChangePointTableColumns(
        `${statsByHost} | CHANGE_POINT avg_bytes ON bucket BY host`,
        '_source'
      )
    ).toEqual(['host', 'type', '_source', 'pvalue']);
    expect(
      getChangePointTableColumns(
        `${statsByHost} | CHANGE_POINT avg_bytes ON bucket BY host, service`,
        '_source'
      )
    ).toEqual(['host', 'service', 'type', '_source', 'pvalue']);
  });

  it('uses final names after later RENAME commands', () => {
    expect(
      getChangePointTableColumns(
        `${statsByHost} | CHANGE_POINT avg_bytes ON bucket BY host | RENAME host AS server, type AS t`,
        '_source'
      )
    ).toEqual(['server', 't', '_source', 'pvalue']);
  });

  it('keeps a BY column named type before the aliased output columns', () => {
    expect(
      getChangePointTableColumns(
        'FROM idx | STATS avg_bytes = AVG(bytes) BY `type`, bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket AS change_point_type, change_point_pvalue BY `type`',
        '_source'
      )
    ).toEqual(['type', 'change_point_type', '_source', 'change_point_pvalue']);
  });

  it('removes duplicates when a rename collides with an output column', () => {
    expect(
      getChangePointTableColumns(
        `${statsByHost} | CHANGE_POINT avg_bytes ON bucket BY host | RENAME host AS pvalue`,
        '_source'
      )
    ).toEqual(['pvalue', 'type', '_source']);
  });

  it('falls back to type, Summary, and pvalue for invalid queries or queries without CHANGE_POINT', () => {
    expect(getChangePointTableColumns('FROM idx | STATS c = COUNT()', '_source')).toEqual([
      'type',
      '_source',
      'pvalue',
    ]);
    expect(getChangePointTableColumns('FROM | | CHANGE_POINT', '_source')).toEqual([
      'type',
      '_source',
      'pvalue',
    ]);
  });

  it('falls back to the default output columns for an incomplete RENAME', () => {
    const esql = 'FROM a | CHANGE_POINT value | RENAME type AS t, pvalue AS';

    expect(getChangePointOutputColumnNames(esql)).toBeUndefined();
    expect(getChangePointTableColumns(esql, '_source')).toEqual(['type', '_source', 'pvalue']);
  });
});

describe('buildChangePointLineDataQuery', () => {
  it('returns pipeline before top-level CHANGE_POINT', () => {
    const q =
      'FROM gallery-* | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket';
    expect(buildChangePointLineDataQuery(q)).toBe(
      'FROM gallery-* | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day)'
    );
  });

  it('strips trailing SORT before CHANGE_POINT', () => {
    const q = 'FROM i | STATS m = AVG(x) BY t | SORT t | CHANGE_POINT m ON t';
    expect(buildChangePointLineDataQuery(q)).toBe('FROM i | STATS m = AVG(x) BY t');
  });

  it('returns undefined when CHANGE_POINT only appears inside FORK branches', () => {
    const forkQuery = `FROM gallery-*
| FORK
  ( WHERE referer == "http://a.com" | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | SORT bucket | CHANGE_POINT avg_bytes ON bucket )
  ( WHERE referer == "http://b.com" | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) | CHANGE_POINT avg_bytes ON bucket )
| WHERE type IS NOT NULL`;
    expect(buildChangePointLineDataQuery(forkQuery)).toBeUndefined();
  });

  it('returns undefined for top-level CHANGE_POINT after FORK', () => {
    const forkQuery = `FROM gallery-*
| FORK
  ( WHERE referer == "http://a.com" | STATS avg_bytes = AVG(bytes) BY bucket = BUCKET(@timestamp, 1 day) )
| CHANGE_POINT avg_bytes ON bucket`;
    expect(buildChangePointLineDataQuery(forkQuery)).toBeUndefined();
  });
});

describe('formatEsqlIdentifier', () => {
  it('leaves simple identifiers unquoted', () => {
    expect(formatEsqlIdentifier('host')).toBe('host');
  });

  it('backticks identifiers with dots', () => {
    expect(formatEsqlIdentifier('k8s.pod.name')).toBe('`k8s.pod.name`');
  });

  it('escapes backticks in identifiers', () => {
    expect(formatEsqlIdentifier('weird`id')).toBe('`weird``id`');
  });
});

describe('formatEsqlLiteral', () => {
  it('formats empty string as an empty ES|QL string literal', () => {
    expect(formatEsqlLiteral('')).toBe('""');
  });

  it('quotes strings', () => {
    expect(formatEsqlLiteral('a"b')).toBe('"a\\"b"');
  });

  it('escapes control characters in strings', () => {
    expect(formatEsqlLiteral('a\nb\rc\td')).toBe('"a\\nb\\rc\\td"');
  });

  it('formats finite numbers', () => {
    expect(formatEsqlLiteral(3.5)).toBe('3.5');
  });

  it('formats booleans', () => {
    expect(formatEsqlLiteral(false)).toBe('false');
  });

  it('formats Date as ISO string literal', () => {
    const d = new Date('2023-11-14T22:13:20.000Z');
    expect(formatEsqlLiteral(d)).toBe('"2023-11-14T22:13:20.000Z"');
  });

  it('returns undefined for null and undefined', () => {
    expect(formatEsqlLiteral(null)).toBeUndefined();
    expect(formatEsqlLiteral(undefined)).toBeUndefined();
  });

  it('formats bigint as unquoted literal', () => {
    expect(formatEsqlLiteral(BigInt(42))).toBe('42');
  });

  it('formats non-finite numbers as quoted strings', () => {
    expect(formatEsqlLiteral(NaN)).toBe('"NaN"');
    expect(formatEsqlLiteral(Infinity)).toBe('"Infinity"');
  });
});

describe('formatEsqlEntityPredicate', () => {
  it('uses equality for values with literals', () => {
    expect(formatEsqlEntityPredicate('host', 'web-1')).toBe('host == "web-1"');
  });

  it('uses IS NULL for null and undefined', () => {
    expect(formatEsqlEntityPredicate('host', null)).toBe('host IS NULL');
    expect(formatEsqlEntityPredicate('host', undefined)).toBe('host IS NULL');
  });
});

describe('appendEntityFiltersToChangePointLineEsql', () => {
  it('returns the query unchanged when there are no entity columns', () => {
    const q = 'FROM idx | STATS m = AVG(x) BY t';
    expect(appendEntityFiltersToChangePointLineEsql(q, { host: 'a' }, [])).toBe(q);
  });

  it('appends WHERE for entity columns', () => {
    const q = 'FROM idx | STATS m = AVG(x) BY host, t';
    expect(appendEntityFiltersToChangePointLineEsql(q, { host: 'pod-a' }, ['host'])).toBe(
      'FROM idx | STATS m = AVG(x) BY host, t | WHERE host == "pod-a"'
    );
  });

  it('combines multiple predicates with AND', () => {
    const q = 'FROM idx | STATS m = AVG(x) BY a, b, t';
    expect(appendEntityFiltersToChangePointLineEsql(q, { a: 1, b: 'x' }, ['a', 'b'])).toBe(
      'FROM idx | STATS m = AVG(x) BY a, b, t | WHERE a == 1 AND b == "x"'
    );
  });

  it('uses IS NULL for missing entity values', () => {
    const q = 'FROM idx | STATS m = AVG(x) BY host, t';
    expect(
      appendEntityFiltersToChangePointLineEsql(q, { host: null, other: 'ok' }, ['host', 'other'])
    ).toBe('FROM idx | STATS m = AVG(x) BY host, t | WHERE host IS NULL AND other == "ok"');
  });

  it('appends WHERE for entity columns with empty string values', () => {
    // Regression: formatEsqlLiteral("") previously returned undefined, silently dropping the
    // filter. Empty strings are valid ES|QL literals and must produce host == "".
    const q = 'FROM idx | STATS m = AVG(x) BY host, t';
    expect(
      appendEntityFiltersToChangePointLineEsql(q, { host: '', other: 'ok' }, ['host', 'other'])
    ).toBe('FROM idx | STATS m = AVG(x) BY host, t | WHERE host == "" AND other == "ok"');
  });

  it('always appends WHERE for all entity columns regardless of existing pipeline constraints', () => {
    const line =
      'FROM gallery-* | WHERE clientip == "5.255.253.75" | STATS avg_bytes = AVG(bytes) BY clientip, bucket = BUCKET(@timestamp, 1 day)';
    expect(
      appendEntityFiltersToChangePointLineEsql(line, { clientip: '5.255.253.75' }, ['clientip'])
    ).toBe(`${line} | WHERE clientip == "5.255.253.75"`);
  });
});

describe('narrowChangePointEsqlToEntity', () => {
  const query =
    'FROM idx | STATS m = AVG(x) BY host, bucket = BUCKET(@timestamp, 1 day) | SORT bucket | CHANGE_POINT m ON bucket BY host';

  it('inserts WHERE immediately before CHANGE_POINT', () => {
    expect(narrowChangePointEsqlToEntity(query, { host: 'pod-a' }, ['host'])).toBe(
      'FROM idx | STATS m = AVG(x) BY host, bucket = BUCKET(@timestamp, 1 day) | SORT bucket | WHERE host == "pod-a" | CHANGE_POINT m ON bucket BY host'
    );
  });

  it('combines predicates for multiple entity columns', () => {
    expect(
      narrowChangePointEsqlToEntity(query, { host: 'pod-a', other: 1 }, ['host', 'other'])
    ).toBe(
      'FROM idx | STATS m = AVG(x) BY host, bucket = BUCKET(@timestamp, 1 day) | SORT bucket | WHERE host == "pod-a" AND other == 1 | CHANGE_POINT m ON bucket BY host'
    );
  });

  it('keeps null and empty string values', () => {
    expect(narrowChangePointEsqlToEntity(query, { host: null }, ['host'])).toContain(
      'WHERE host IS NULL | CHANGE_POINT'
    );
    expect(narrowChangePointEsqlToEntity(query, { host: '' }, ['host'])).toContain(
      'WHERE host == "" | CHANGE_POINT'
    );
  });

  it('returns the original query when there are no entity columns', () => {
    expect(narrowChangePointEsqlToEntity(query, {}, [])).toBe(query);
  });

  it('keeps a comment between the pipe and CHANGE_POINT', () => {
    expect(
      narrowChangePointEsqlToEntity(
        'FROM idx | STATS m = AVG(x) BY host | /* note */ CHANGE_POINT m',
        { host: 'a' },
        ['host']
      )
    ).toBe('FROM idx | STATS m = AVG(x) BY host | WHERE host == "a" | /* note */ CHANGE_POINT m');
    expect(
      narrowChangePointEsqlToEntity(
        'FROM idx | STATS m = AVG(x) BY host\n| // note\nCHANGE_POINT m',
        { host: 'a' },
        ['host']
      )
    ).toBe('FROM idx | STATS m = AVG(x) BY host | WHERE host == "a"\n| // note\nCHANGE_POINT m');
  });

  it('keeps an existing WHERE and inserts the entity filter before CHANGE_POINT', () => {
    const withWhere = 'FROM idx | WHERE region == "east" | CHANGE_POINT m ON @timestamp BY host';
    expect(narrowChangePointEsqlToEntity(withWhere, { host: 'a' }, ['host'])).toBe(
      'FROM idx | WHERE region == "east" | WHERE host == "a" | CHANGE_POINT m ON @timestamp BY host'
    );
  });

  it('returns undefined for invalid queries, queries without CHANGE_POINT, and FORK queries', () => {
    expect(narrowChangePointEsqlToEntity('not esql', { host: 'a' }, ['host'])).toBeUndefined();
    expect(
      narrowChangePointEsqlToEntity('FROM idx | STATS m = AVG(x)', { host: 'a' }, ['host'])
    ).toBeUndefined();
    expect(
      narrowChangePointEsqlToEntity(
        'FROM idx | FORK (WHERE host == "a" | CHANGE_POINT m ON @timestamp)',
        { host: 'a' },
        ['host']
      )
    ).toBeUndefined();
  });
});
