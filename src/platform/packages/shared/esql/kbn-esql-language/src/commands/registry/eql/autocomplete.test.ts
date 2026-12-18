/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { expectSuggestions, suggest } from '../../../__tests__/commands/autocomplete';
import { mockContext } from '../../../__tests__/commands/context_fixtures';
import { autocomplete } from './autocomplete';

const context = {
  ...mockContext,
  sources: [
    { name: 'logs-app', hidden: false },
    { name: 'metrics-app', hidden: false },
    { name: '.hidden-index', hidden: true },
  ],
};

const complete = (query: string, expected: string[]) =>
  expectSuggestions(query, expected, context, 'eql', undefined, autocomplete);

const QUERY_STRINGS = ['"$0"', '"""$0"""'];
const PIPE = ['\n', '| '];
const AFTER_QUERY = ['METADATA ', 'WITH { "size": $0 }', ...PIPE];
const OPTIONS = [
  '"size": ',
  '"fetch_size": ',
  '"timestamp_field": "$0"',
  '"tiebreaker_field": "$0"',
  '"event_category_field": "$0"',
  '"result_position": "$0"',
  '"allow_partial_sequence_results": ',
  '"max_samples_per_key": ',
];

describe('EQL autocomplete', () => {
  describe('sources', () => {
    it('suggests the visible sources after EQL', async () => {
      await complete('EQL ', ['logs-app', 'metrics-app']);
    });

    it('suggests the sources while one is typed', async () => {
      await complete('EQL log', ['logs-app', 'metrics-app']);
    });

    it('suggests a comma or the query string after a complete source', async () => {
      await complete('EQL logs-app', ['logs-app, ', 'logs-app "$0"', 'logs-app """$0"""']);
    });

    it('treats a wildcard pattern that matches a source as complete', async () => {
      await complete('EQL logs-*', ['logs-*, ', 'logs-* "$0"', 'logs-* """$0"""']);
    });

    it('leaves the sources already used out after a comma', async () => {
      await complete('EQL logs-app, ', ['metrics-app']);
      await complete('EQL logs-app,', ['metrics-app']);
    });

    it('reads the source being typed after a comma without a space', async () => {
      await complete('EQL logs-app,metrics-app', [
        'metrics-app, ',
        'metrics-app "$0"',
        'metrics-app """$0"""',
      ]);
    });
  });

  describe('query string', () => {
    it('suggests a comma or the query string after the sources', async () => {
      await complete('EQL logs-app ', [',', ...QUERY_STRINGS]);
    });

    it.each([
      'EQL logs-app "',
      'EQL logs-app "process where ',
      'EQL logs-app "process where process.name == \\"cmd',
      'EQL logs-app """',
      'EQL logs-app """process where process.name == "cmd.exe" ',
    ])('suggests nothing inside the query string: %s', async (query) => {
      await complete(query, []);
    });

    it('suggests nothing with the cursor inside a closed query string', async () => {
      const query = 'EQL logs-app "process where true"';
      const suggestions = await suggest(
        query,
        context,
        'eql',
        undefined,
        autocomplete,
        query.indexOf('where')
      );
      expect(suggestions).toEqual([]);
    });
  });

  describe('after the query string', () => {
    it.each([
      'EQL logs-app "process where true" ',
      'EQL logs-app """process where process.name == "cmd.exe" """ ',
      'EQL logs-app ?eql_query ',
    ])('suggests METADATA, WITH with size and a pipe: %s', async (query) => {
      await complete(query, AFTER_QUERY);
    });
  });

  describe('METADATA', () => {
    it('suggests only the metadata fields an EQL response carries', async () => {
      await complete('EQL logs-app "any where true" METADATA ', ['_index', '_id', '_source']);
    });

    it.each([
      [
        'a partial field',
        'EQL logs-app "any where true" METADATA _i',
        ['_index', '_id', '_source'],
      ],
      [
        'a field right after a comma',
        'EQL logs-app "any where true" METADATA _id,_in',
        ['_index', '_source'],
      ],
    ])(
      'suggests only the fields, which the typed word filters, while typing %s',
      async (_, query, expected) => {
        await complete(query, expected);
      }
    );

    it('goes on from a complete field, keeping it', async () => {
      await complete('EQL logs-app "any where true" METADATA _id', [
        '_id, ',
        '_id WITH { "size": $0 }',
        '_id\n',
        '_id | ',
      ]);
    });

    it('suggests no comma after a complete field once every field is used', async () => {
      await complete('EQL logs-app "any where true" METADATA _id, _index, _source', [
        '_source WITH { "size": $0 }',
        '_source\n',
        '_source | ',
      ]);
    });

    it('leaves the fields already used out', async () => {
      await complete('EQL logs-app "any where true" METADATA _id, ', ['_index', '_source']);
    });

    it('suggests a comma, WITH and a pipe after a field', async () => {
      await complete('EQL logs-app "any where true" METADATA _id ', [
        ',',
        'WITH { "size": $0 }',
        ...PIPE,
      ]);
    });

    it('suggests no comma once every field is used', async () => {
      await complete('EQL logs-app "any where true" METADATA _id, _index, _source ', [
        'WITH { "size": $0 }',
        ...PIPE,
      ]);
    });
  });

  describe('WITH', () => {
    it('suggests a config placeholder after WITH', async () => {
      await complete('EQL logs-app "any where true" WITH ', ['{ $0 }']);
    });

    it('suggests the options inside the map, size first', async () => {
      const suggestions = await suggest(
        'EQL logs-app "any where true" WITH { ',
        context,
        'eql',
        undefined,
        autocomplete
      );
      expect(suggestions.map(({ text }) => text)).toEqual(OPTIONS);
    });

    it('suggests the unused options after a value', async () => {
      await complete(
        'EQL logs-app "any where true" WITH { "size": 100, ',
        OPTIONS.filter((option) => !option.startsWith('"size"'))
      );
    });

    it('suggests the result_position values', async () => {
      await complete('EQL logs-app "any where true" WITH { "result_position": ', [
        '"head"',
        '"tail"',
      ]);
    });

    it('suggests true and false for a boolean option', async () => {
      await complete('EQL logs-app "any where true" WITH { "allow_partial_sequence_results": ', [
        'true',
        'false',
      ]);
    });

    it('suggests the options after METADATA too', async () => {
      await complete('EQL logs-app "any where true" METADATA _id WITH { ', OPTIONS);
    });

    it('suggests a pipe after the map', async () => {
      await complete('EQL logs-app "any where true" WITH { "size": 100 } ', PIPE);
    });
  });
});
