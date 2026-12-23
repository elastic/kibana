/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { BasicPrettyPrinter, Parser } from '@elastic/esql';
import type { ESQLCommand } from '@elastic/esql/types';
import type { ESQLFieldWithMetadata } from '@kbn/esql-types';
import type { IAdditionalFields } from '../registry';
import { columnsAfter } from './columns_after';

const INDEX_FIELDS: ESQLFieldWithMetadata[] = [
  { name: '@timestamp', type: 'date', userDefined: false },
  { name: 'process.name', type: 'keyword', userDefined: false },
  { name: '_join_keys', type: 'text', userDefined: false },
];

const getColumns = async (query: string) => {
  const fromFrom = jest.fn(async (_command: ESQLCommand) => INDEX_FIELDS);
  const additionalFields: IAdditionalFields = {
    fromFrom,
    fromJoin: jest.fn(),
    fromEnrich: jest.fn(),
  };
  const {
    root: {
      commands: [command],
    },
  } = Parser.parse(query);

  const columns = await columnsAfter(command, [], query, additionalFields);
  const fetchedQueries = fromFrom.mock.calls.map(([fromCommand]) =>
    BasicPrettyPrinter.command(fromCommand)
  );

  return { columns: columns.map(({ name, type }) => [name, type]), fetchedQueries };
};

describe('EQL > columnsAfter', () => {
  it('returns the columns FROM returns for the same targets and metadata', async () => {
    const { columns, fetchedQueries } = await getColumns(
      'EQL logs-*, -logs-old "process where true" METADATA _index, _id WITH { "size": 10 }'
    );

    expect(fetchedQueries).toEqual(['FROM logs-*, -logs-old METADATA _index, _id']);
    expect(columns).toEqual([
      ['@timestamp', 'date'],
      ['process.name', 'keyword'],
      ['_join_keys', 'text'],
    ]);
  });

  it.each([
    'EQL logs "sequence by process.pid [process where true] [network where true]"',
    'EQL logs """  SAMPLE by host [any where true] [any where true]"""',
  ])('puts the match columns first, hiding mapped fields of the same name: %s', async (query) => {
    const { columns } = await getColumns(query);

    expect(columns).toEqual([
      ['_sequence', 'long'],
      ['_sequence_stage', 'integer'],
      ['_join_keys', 'keyword'],
      ['@timestamp', 'date'],
      ['process.name', 'keyword'],
    ]);
  });

  it('adds no match columns for an event query', async () => {
    const { columns } = await getColumns('EQL logs "process where true"');

    expect(columns.map(([name]) => name)).toEqual(['@timestamp', 'process.name', '_join_keys']);
  });

  it('keeps the match columns for a query parameter, which can hold a sequence query', async () => {
    const { columns } = await getColumns('EQL logs ?eql_query');

    expect(columns.map(([name]) => name)).toEqual([
      '_sequence',
      '_sequence_stage',
      '_join_keys',
      '@timestamp',
      'process.name',
    ]);
  });

  it('fetches nothing without a target', async () => {
    const { columns, fetchedQueries } = await getColumns('EQL ');

    expect(columns).toEqual([]);
    expect(fetchedQueries).toEqual([]);
  });
});
