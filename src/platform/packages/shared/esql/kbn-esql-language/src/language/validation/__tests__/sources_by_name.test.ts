/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLSourceResult } from '@kbn/esql-types';
import { validateQuery } from '../validation';

const toSources = (names: string[]): ESQLSourceResult[] =>
  names.map((name) => ({ name, hidden: false }));

const setup = (existing: string[] = []) => {
  const getSources = jest.fn(async () => toSources(existing));
  const getSourcesByName = jest.fn(async (names: string[]) =>
    toSources(names.filter((name) => existing.includes(name)))
  );
  const validate = async (query: string) => {
    const { errors } = await validateQuery(query, { getSources, getSourcesByName });
    return errors.map((error) => ('text' in error ? error.text : error.message));
  };

  return { getSources, getSourcesByName, validate };
};

describe('validation with getSourcesByName', () => {
  it('asks only for the sources the query names', async () => {
    const { getSources, getSourcesByName, validate } = setup(['logs', 'metrics']);

    expect(await validate('FROM logs, metrics | LIMIT 1')).toEqual([]);

    expect(getSourcesByName).toHaveBeenCalledTimes(1);
    expect(getSourcesByName).toHaveBeenCalledWith(['logs', 'metrics']);
    expect(getSources).not.toHaveBeenCalled();
  });

  it('checks regular JOIN sources by name and skips lookup indices and LET bindings', async () => {
    const { getSourcesByName, validate } = setup(['logs', 'users']);
    await validate(
      'LET deps = (ROW id = 1); FROM logs | INNER JOIN users ON id | LEFT OUTER JOIN deps ON id | LOOKUP JOIN teams ON id'
    );
    expect(getSourcesByName).toHaveBeenCalledWith(['logs', 'users']);
  });

  it('reports a source that does not exist', async () => {
    const { validate } = setup(['logs']);

    expect(await validate('FROM logs, missing')).toEqual(['Unknown data source "missing"']);
  });

  it('does not look up wildcard, dot-prefixed or excluded sources', async () => {
    const { getSourcesByName, validate } = setup();

    expect(await validate('FROM logs-*, remote-*:logs, .ds-logs-000001, -excluded')).toEqual([]);
    expect(await validate('FROM "-excluded"')).toEqual([]);

    expect(getSourcesByName).not.toHaveBeenCalled();
  });

  it('leaves the excluded sources out of a quoted list', async () => {
    const { getSourcesByName, validate } = setup(['logs']);

    await validate('FROM "logs,-excluded"');

    expect(getSourcesByName).toHaveBeenCalledWith(['logs']);
  });

  it('asks once for a source that the query names twice', async () => {
    const { getSourcesByName, validate } = setup(['logs']);

    expect(await validate('FROM logs, logs')).toEqual([]);

    expect(getSourcesByName).toHaveBeenCalledWith(['logs']);
  });

  it('looks up remote, quoted and failure store sources by their clean name', async () => {
    const { getSourcesByName, validate } = setup(['remote:logs', 'a', 'b', 'events', 'metrics']);

    expect(
      await validate('FROM remote:logs, "a,b", events::failures, "metrics::failures"')
    ).toEqual([]);

    expect(getSourcesByName).toHaveBeenCalledWith(['remote:logs', 'a', 'b', 'events', 'metrics']);
  });

  it('collects the sources of TS, EQL, subqueries and LET bodies', async () => {
    const { getSourcesByName, validate } = setup();

    await validate('TS metrics');
    await validate('EQL events "any where true"');
    await validate('FROM logs, (FROM nested | LIMIT 1)');
    await validate('LET a = (FROM in_let); FROM a');

    expect(getSourcesByName.mock.calls.map(([names]) => names)).toEqual([
      ['metrics'],
      ['events'],
      expect.arrayContaining(['logs', 'nested']),
      expect.arrayContaining(['in_let']),
    ]);
  });

  it('does not look anything up for a query without a source command', async () => {
    const { getSourcesByName, validate } = setup();

    await validate('ROW a = 1');

    expect(getSourcesByName).not.toHaveBeenCalled();
  });

  it('falls back to getSources when getSourcesByName is not provided', async () => {
    const getSources = jest.fn(async () => toSources(['logs']));

    const { errors } = await validateQuery('FROM logs, missing', { getSources });

    expect(getSources).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
  });

  it('validates the sources when only getSourcesByName is provided', async () => {
    const getSourcesByName = jest.fn(async () => toSources(['logs']));

    const { errors } = await validateQuery('FROM logs, missing', { getSourcesByName });

    expect(errors.map((error) => ('text' in error ? error.text : error.message))).toEqual([
      'Unknown data source "missing"',
    ]);
  });
});
