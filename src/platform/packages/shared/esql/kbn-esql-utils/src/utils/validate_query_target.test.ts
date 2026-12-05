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

  it('accepts a switch to a part of the target, or one that adds an exclusion', () => {
    expect(
      checkQuerySources({
        query: 'FROM logs-jan | LIMIT 10',
        target: 'logs-jan,logs-feb',
        availableSources,
      })
    ).toEqual({ status: 'switched', target: 'logs-jan' });
    expect(
      checkQuerySources({
        query: 'FROM logs-*,-logs-feb | LIMIT 10',
        target: 'logs-*',
        availableSources,
      })
    ).toEqual({ status: 'switched', target: 'logs-*,-logs-feb' });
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
    ).toEqual({ status: 'invalid', error: expect.stringContaining('TS source command') });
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

  it('has nothing to compare for a sourceless query', () => {
    expect(checkQuerySources({ query: 'ROW a = 1', target: 'logs-jan', availableSources })).toEqual(
      {
        status: 'kept',
      }
    );
  });
});
