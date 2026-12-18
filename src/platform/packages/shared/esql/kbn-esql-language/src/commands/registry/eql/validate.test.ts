/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { Parser } from '@elastic/esql';
import { mockContext } from '../../../__tests__/commands/context_fixtures';
import { expectErrors } from '../../../__tests__/commands/validation';
import { getNamedSubqueries } from '../../definitions/utils/named_subqueries';
import type { ICommandContext } from '../types';
import { validate } from './validate';

const context: ICommandContext = {
  ...mockContext,
  views: [{ name: 'my-view', query: 'FROM index' }],
  datasets: [{ name: 'my-dataset', data_source: 'my-source', resource: 'my-resource' }],
};

const check = (query: string, errors: string[] = [], commandContext = context) =>
  expectErrors(query, errors, commandContext, 'eql', validate);

describe('EQL validation', () => {
  it.each([
    'EQL index "any where true"',
    'EQL index, other_index "any where true"',
    'EQL index, -other_index "any where true"',
    'EQL ind* "any where true"',
    'EQL index """process where process.name == "cmd.exe" """',
    'EQL index ?eql_query',
    'EQL index "any where true" METADATA _index, _id, _source',
    'EQL index "any where true" WITH { "size": 100, "result_position": "head" }',
    'EQL index "any where true" WITH { "timestamp_field": "ts", "tiebreaker_field": "id", "event_category_field": "category" }',
    'EQL index "sequence [any where true] [any where true]" WITH { "fetch_size": 500, "allow_partial_sequence_results": true }',
    'EQL index "sample by host [any where true] [any where true]" WITH { "max_samples_per_key": 2 }',
    'EQL index "any where true" WITH { "SIZE": 10, "Result_Position": "TAIL" }',
    'EQL index "any where true" | ENRICH _coordinator:policy',
  ])('accepts %s', (query) => {
    check(query);
  });

  it('reports an unknown index', () => {
    check('EQL missing_index "any where true"', ['Unknown index "missing_index"']);
  });

  it.each(['my-view', 'my-dataset'])('rejects the %s target, which is not an index', (name) => {
    check(`EQL index, ${name} "any where true"`, [
      `EQL can only query indices, data streams and aliases, not ["${name}"]. Use FROM ${name} instead.`,
    ]);
  });

  it('rejects a LET binding as the target', () => {
    const query = 'LET logs = (FROM index); EQL logs "any where true"';
    const { root } = Parser.parse(query);

    check(
      query,
      [
        'EQL can only query indices, data streams and aliases, not ["logs"]. Use FROM logs instead.',
      ],
      { ...context, namedSubqueries: getNamedSubqueries(root.header) }
    );
  });

  it.each(['_score', '_version', '_*'])('rejects the %s metadata field', (field) => {
    check(`EQL index "any where true" METADATA ${field}`, [
      `Metadata field "${field}" is not available. Available metadata fields are: [_index, _id, _source]`,
    ]);
  });

  it('rejects an unknown option', () => {
    check('EQL index "any where true" WITH { "unknown": 1 }', ['Unknown parameter "unknown".']);
  });

  it('rejects the indices option with a hint', () => {
    check('EQL index "any where true" WITH { "indices": "other_index" }', [
      'EQL does not accept the "indices" option. Put the indices before the EQL query instead.',
    ]);
  });

  it('rejects an invalid result_position value', () => {
    check('EQL index "any where true" WITH { "result_position": "middle" }', [
      'Invalid value "middle" for parameter "result_position". Expected one of: head, tail.',
    ]);
  });

  it.each([
    ['size', '"10"', 'integer', 'keyword'],
    ['allow_partial_sequence_results', '"yes"', 'boolean', 'keyword'],
    ['timestamp_field', '10', 'keyword', 'integer'],
  ])('rejects a wrongly typed %s option', (name, value, expectedType, actualType) => {
    check(`EQL index "any where true" WITH { "${name}": ${value} }`, [
      `Invalid type for parameter "${name}". Expected type: ${expectedType}. Received: ${actualType}.`,
    ]);
  });

  it('rejects a remote ENRICH after the command', () => {
    check('EQL index "any where true" | ENRICH _remote:policy', [
      'ENRICH with the _remote mode cannot follow an EQL command',
    ]);
  });
});
