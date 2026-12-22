/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLFieldWithMetadata } from '@kbn/esql-types';
import { esqlCommandRegistry } from '../../commands/registry';
import { TIME_SYSTEM_PARAMS } from '../../commands/definitions/utils/literals';
import { timeUnitsToSuggest } from '../../commands/definitions/constants';
import { withAutoSuggest } from '../../commands/definitions/utils/autocomplete/helpers';
import { METADATA_FIELDS } from '../../commands/registry/options/metadata/fields';
import { ESQL_STRING_TYPES, ESQL_COMMON_NUMERIC_TYPES } from '../../commands/definitions/types';
import { getSafeInsertText } from '../../commands/definitions/utils';
import { scalarFunctionDefinitions } from '../../commands/definitions/generated/scalar_functions';
import { getDateHistogramCompletionItem } from '../../commands/registry/complete_items';
import { getRecommendedQueriesTemplates } from '../../commands/registry/options/recommended_queries';
import type { ISuggestionItem } from '../../commands/registry/types';
import { Location } from '../../commands/registry/types';
import type { PartialSuggestionWithText, SuggestOptions } from './__tests__/helpers';
import {
  attachParameterHelperCommand,
  attachTriggerCommand,
  createCustomCallbackMocks,
  fields,
  getFieldNamesByType,
  getFunctionSignaturesByReturnType,
  getPolicyFields,
  policies,
  setup,
  TIME_PICKER_SUGGESTION,
} from './__tests__/helpers';
import { suggest } from './autocomplete';
import { datasets, editorExtensions, views } from '../../__tests__/language/helpers';
import { mapRecommendedQueriesFromExtensions } from './recommended_queries_helpers';
import { EDITOR_MARKER } from '../../commands/definitions/constants';

const getRecommendedQueriesSuggestionsFromTemplates = (
  fromCommand: string,
  timeField?: string,
  categorizationField?: string
) =>
  getRecommendedQueriesTemplates({
    fromCommand,
    timeField,
    categorizationField,
  });

describe('autocomplete', () => {
  it.each(['', 'LEFT ', 'INNER J'])(
    'does not suggest hidden JOIN types for "%s"',
    async (prefix) => {
      const { suggest: suggestAtCaret } = await setup();
      const labels = (await suggestAtCaret('FROM index | ' + prefix + '/')).map(
        ({ label }) => label
      );
      expect(labels).not.toContain('LEFT OUTER JOIN');
      expect(labels).not.toContain('INNER JOIN');
    }
  );

  describe('with the hidden JOIN types shown', () => {
    beforeEach(() => {
      for (const type of esqlCommandRegistry.getCommandByName('join')?.metadata.types ?? []) {
        if (type.hidden) jest.replaceProperty(type, 'hidden', false);
      }
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([
      ['', 'LEFT OUTER JOIN'],
      ['', 'INNER JOIN'],
      ['', 'LOOKUP JOIN'],
      ['LEFT OU', 'LEFT OUTER JOIN'],
      ['LEFT   OUTER J', 'LEFT OUTER JOIN'],
      ['LEFT ', 'LEFT OUTER JOIN'],
      ['left outer ', 'LEFT OUTER JOIN'],
      ['LEFT OUTER J', 'LEFT OUTER JOIN'],
      ['INNER J', 'INNER JOIN'],
    ])('completes JOIN prefix "%s" as %s', async (prefix, mnemonic) => {
      const pipeline = 'FROM index | ';
      const query = pipeline + prefix;
      const { suggest: suggestAtCaret } = await setup();
      const suggestions = await suggestAtCaret(query + '/');
      const item = suggestions.find(({ label }) => label === mnemonic);
      expect(item?.text.trimEnd().replace(/ \$0$/, '')).toBe(mnemonic);
      if (prefix) {
        expect(item?.rangeToReplace).toEqual({ start: pipeline.length, end: query.length });
      }
    });

    it.each([
      ['LEFT OU/TER JOIN', 'LEFT OUTER JOIN'],
      ['INNER JO/IN', 'INNER JOIN'],
    ])('replaces the full command in %s', async (input, mnemonic) => {
      const { suggest: atCaret } = await setup();
      const prefix = 'FROM index | ';
      const items = await atCaret(prefix + input + ' users ON id');
      expect(items.find(({ label }) => label === mnemonic)?.rangeToReplace).toEqual({
        start: prefix.length,
        end: prefix.length + mnemonic.length,
      });
    });
  });

  it.each(['', 'new_idx'])(
    'anchors lookup creation at the selected target "%s"',
    async (indexName) => {
      const prefix = 'ROW id = 1 | LOOKUP JOIN new_idx ON id | LOOKUP JOIN ';
      const query = prefix + indexName + ' ON id';
      const items = await suggest(query, prefix.length + indexName.length, {
        ...createCustomCallbackMocks(),
        canCreateLookupIndex: async () => true,
      });
      const create = items.find(({ command }) => command?.id === 'esql.lookup_index.create');
      expect(create?.command?.arguments).toEqual([
        { indexName, targetStart: String(prefix.length) },
      ]);
    }
  );

  describe.each(['INNER JOIN', 'LEFT OUTER JOIN'])('%s inside FORK', (mnemonic) => {
    it('suggests ON after the target closes and branch actions after the branch closes', async () => {
      const { assertSuggestions, suggest: atCaret } = await setup();
      const prefix = `ROW k = 1 | FORK (${mnemonic} (ROW k = 1)`;
      await assertSuggestions(prefix + ' /', ['ON ']);
      const items = await atCaret(prefix + ' ON k) /');
      expect(items.map(({ label }) => label)).toContain('New branch');
    });

    it.each([
      ['us^ers ON id', 'users'],
      ['(ROW id = 1) ON i^d', 'id'],
    ])('replaces the full token in %s', async (input, label) => {
      const prefix = `ROW id = 1 | FORK (${mnemonic} `;
      const query = prefix + input.replace('^', '') + ') (WHERE id > 0)';
      const callbacks = createCustomCallbackMocks(undefined, [{ name: 'users', hidden: false }]);
      const items = await suggest(query, prefix.length + input.indexOf('^'), callbacks);
      const start = prefix.length + input.replace('^', '').lastIndexOf(label);
      expect(items.find((item) => item.label === label)?.rangeToReplace).toEqual({
        start,
        end: start + label.length,
      });
    });
  });

  it.each([
    'INNER JOIN current ON /',
    'LEFT OUTER JOIN later ON /',
    'INNER JOIN (FROM later) ON /',
    'INNER JOIN later ON id | KEEP /',
    'LEFT OUTER JOIN current ON id | KEEP /',
  ])('does not request columns for invalid bindings in %s', async (join) => {
    const { suggest: atCaret } = await setup();
    const getColumnsFor = jest.fn(async () => []);
    const items = await atCaret(
      `LET current = (ROW id = 1 | ${join}); LET later = (ROW id = 2, hidden = 1); FROM current`,
      { callbacks: { ...createCustomCallbackMocks(), getColumnsFor } }
    );
    expect(getColumnsFor).not.toHaveBeenCalled();
    expect(items.map(({ label }) => label)).not.toContain('hidden');
  });

  describe.each(['LEFT OUTER JOIN', 'INNER JOIN'])('%s target completion', (mnemonic) => {
    const prefix = `FROM events | ${mnemonic} `;
    const callbacks = {
      ...createCustomCallbackMocks(undefined, [{ name: 'departments', hidden: false }]),
      canCreateLookupIndex: jest.fn(async () => true),
    };
    it('suggests regular sources and subquery snippets', async () => {
      const { suggest: atCaret } = await setup();
      const items = await atCaret(prefix + '/', { callbacks });
      expect(items.map(({ label }) => label)).toEqual(
        expect.arrayContaining(['departments', 'view_1', 'dataset_1', '(FROM ...)'])
      );
      expect(callbacks.getJoinIndices).not.toHaveBeenCalled();
      expect(callbacks.canCreateLookupIndex).not.toHaveBeenCalled();
    });

    it.each(['dep^old', '"dep^old"', '^old', '^(FROM users | KEEP id)'])(
      'preserves ON when replacing %s',
      async (input) => {
        const query = prefix + input.replace('^', '') + ' ON id';
        const items = await suggest(query, prefix.length + input.indexOf('^'), callbacks);
        const item = items.find(({ label }) => label === 'departments');
        expect(item?.rangeToReplace).toEqual({
          start: prefix.length,
          end: query.indexOf(' ON id'),
        });
      }
    );

    it('suggests a visible LET binding before the closing parenthesis', async () => {
      const { suggest: atCaret } = await setup();
      const items = await atCaret(
        'LET deps = (ROW id = 1); LET joined = (' + prefix + '/); FROM joined',
        { callbacks }
      );
      expect(items.find(({ label }) => label === 'deps')?.detail).toBe('LET');
    });

    it.each(['/* keep */ users', '(ROW id=1\n | KEEP id)'])(
      'avoids unsafe replacement of %s',
      async (target) => {
        expect(await suggest(prefix + target + ' ON id', prefix.length, callbacks)).toEqual([]);
      }
    );

    it('replaces the full partially typed index name', async () => {
      const { suggest: atCaret } = await setup();
      const items = await atCaret(prefix + 'logs-dep/', { callbacks });
      expect(items.find(({ label }) => label === 'departments')?.rangeToReplace).toEqual({
        start: prefix.length,
        end: prefix.length + 'logs-dep'.length,
      });
    });

    it.each([
      ['dep/', 'departments'],
      ['departments O/', 'ON'],
      ['(ROW id = 1) /', 'ON'],
      ['departments /', 'ON'],
      ['(/)', 'FROM'],
      ['(FROM /)', 'departments'],
      ['(FROM departments | /)', 'KEEP'],
      ['(FROM departments | KEEP id) /', 'ON'],
    ])('suggests %s at the target cursor', async (target, label) => {
      const { suggest: atCaret } = await setup();
      const items = await atCaret(prefix + target, { callbacks });
      expect(items.map((item) => item.label)).toContain(label);
    });
  });

  it.each([
    ['INNER JOIN', 'O^N id', 'ON id'],
    ['INNER JOIN', '^ON id', 'ON id'],
    ['INNER JOIN', 'ON^ id', 'ON id'],
    ['INNER JOIN', 'O^', 'ON '],
    ['INNER JOIN', '/* keep */ ^', '/* keep */ ON '],
    ['LEFT OUTER JOIN', '^ON id', 'ON id'],
    ['LEFT OUTER JOIN', '/* keep */ ^', '/* keep */ ON '],
    ['LOOKUP JOIN', '^ON id', 'ON id'],
    ['LOOKUP JOIN', '/* keep */ ^', '/* keep */ ON '],
  ])('accepting ON in %s departments %s gives %s', async (mnemonic, input, expected) => {
    const prefix = `FROM events | ${mnemonic} departments `;
    const query = prefix + input.replace('^', '');
    const callbacks = createCustomCallbackMocks(undefined, [
      { name: 'departments', hidden: false },
    ]);
    const items = await suggest(query, prefix.length + input.indexOf('^'), callbacks);
    const on = items.find(({ label }) => label === 'ON');
    const { start, end } = on?.rangeToReplace ?? { start: -1, end: -1 };
    expect(query.slice(0, start) + on?.text + query.slice(end)).toBe(prefix + expected);
  });

  describe.each(['LEFT OUTER JOIN', 'INNER JOIN'])('columns after %s', (mnemonic) => {
    it('suggests the projected columns from both sides once', async () => {
      const { suggest: atCaret } = await setup();
      const items = await atCaret(
        `ROW id = 1, original = 2 | ${mnemonic} (ROW id = 1, raw = 3 | RENAME raw AS joined) ON id | KEEP /`
      );
      expect(items.map(({ label }) => label).sort()).toEqual(['id', 'joined', 'original']);
    });

    it('resolves a regular source using its FROM query', async () => {
      const query = `ROW id = 1 | ${mnemonic} departments ON id | KEEP `;
      const items = await suggest(query, query.length, {
        getColumnsFor: async (request) =>
          request?.query === 'FROM departments'
            ? [
                { name: 'id', type: 'integer', userDefined: false },
                { name: 'department', type: 'keyword', userDefined: false },
              ]
            : [],
      });
      expect(items.map(({ label }) => label).sort()).toEqual(['department', 'id']);
    });

    it('offers fields from the first join as keys for the next join', async () => {
      const { assertSuggestions } = await setup();
      await assertSuggestions(
        `ROW id = 1 | ${mnemonic} (ROW id = 1, dept = "A") ON id | INNER JOIN (ROW dept = "A") ON /`,
        ['dept ']
      );
    });
  });

  describe.each(['LEFT OUTER JOIN', 'INNER JOIN'])('%s ON completion', (mnemonic) => {
    const prefix = `ROW k = 1, s = "a", left_only = 1, bad = 1 | ${mnemonic} (ROW k = 2.0, s = "b", right_only = 2, bad = "x") ON `;
    it.each([
      ['', ['k ', 's ']],
      ['k ', [', ', '| ', '\n']],
      ['k, ', ['s ']],
      ['k, s ', ['| ', '\n']],
      ['k, s', ['s ']],
      ['(k) ', [', ', '| ', '\n']],
      ['((k)), ', ['s ']],
      ['(k), (s) ', ['| ', '\n']],
      ['(', ['k ', 's ']],
      ['left_only, ', []],
      ['right_only, k ', []],
      ['missing, s', []],
      ['bad, ', []],
      ['bad, k ', []],
      ['k, , ', []],
      ['k, , s ', []],
      [', k ', []],
      ['k, k ', []],
      ['k, k, ', []],
      ['k, s, k ', []],
      ['k == ', []],
    ] as const)('suggests only valid continuations after ON %s', async (input, expected) => {
      const { assertSuggestions } = await setup();
      await assertSuggestions(prefix + input + '/', [...expected]);
    });

    it.each(['/, s', '/k, s', 'k/, s'])('excludes later keys in %s', async (keys) => {
      const { assertSuggestions } = await setup();
      await assertSuggestions(prefix + keys, ['k']);
    });

    it.each(['i^d', '^id', '`i^d`'])('replaces the full key in %s', async (key) => {
      const row = 'ROW id = 1, k = 1';
      const before = row + ' | ' + mnemonic + ' (' + row + ') ON ';
      const query = before + key.replace('^', '') + ', k';
      const items = await suggest(
        query,
        before.length + key.indexOf('^'),
        createCustomCallbackMocks()
      );
      expect(items.map(({ text }) => text)).toEqual(['id']);
      expect(items[0].rangeToReplace).toEqual({
        start: before.length,
        end: query.indexOf(', k', before.length),
      });
    });

    it('matches text with keyword but keeps unsigned and signed integers separate', async () => {
      const query = 'FROM left_keys | ' + mnemonic + ' right_keys ON ';
      const items = await suggest(query, query.length, {
        getColumnsFor: async (request) => {
          const left = request?.query === 'FROM left_keys';
          return [
            { name: 'label', type: left ? 'keyword' : 'text', userDefined: false },
            { name: 'count', type: left ? 'unsigned_long' : 'long', userDefined: false },
          ];
        },
      });
      expect(items.map(({ label }) => label)).toEqual(['label']);
    });

    it('keeps continuation edits after comments', async () => {
      const query = prefix + 'k /* keep */ ';
      const items = await suggest(query, query.length, createCustomCallbackMocks());
      expect(items.find(({ label }) => label === ',')?.rangeToReplace).toEqual({
        start: query.length,
        end: query.length,
      });
    });

    it('preserves a comment before a key', async () => {
      const query = prefix + '/* keep */ ';
      const items = await suggest(query, query.length, createCustomCallbackMocks());
      expect(items.find(({ label }) => label === 'k')?.rangeToReplace).toEqual({
        start: query.length,
        end: query.length,
      });
    });

    it('ignores commas inside quoted keys', async () => {
      const { assertSuggestions } = await setup();
      const row = 'ROW `a,,b` = 1, k = 1';
      await assertSuggestions(`${row} | ${mnemonic} (${row}) ON \`a,,b\`, /`, ['k ']);
    });

    it.each(['user.', '`user'])('completes a partial second key %s', async (partial) => {
      const row = 'ROW id = 1, user.id = 1';
      const before = row + ' | ' + mnemonic + ' (' + row + ') ON id, ';
      const query = before + partial;
      const items = await suggest(query, query.length, createCustomCallbackMocks());
      expect(items.map(({ label }) => label)).toEqual(['user.id']);
      expect(items[0].rangeToReplace).toEqual({ start: before.length, end: query.length });
    });

    it('suggests a compatible key derived from an earlier EVAL assignment', async () => {
      const { assertSuggestions } = await setup();
      await assertSuggestions(
        'ROW k = 1 | ' + mnemonic + ' (ROW id = 1 | EVAL a = id, k = a) ON /',
        ['k ']
      );
    });

    it('filters keys by the types inferred from earlier EVAL assignments in a LET target', async () => {
      const { assertSuggestions } = await setup();
      await assertSuggestions(
        `LET deps = (ROW id = 1 | EVAL a = "x", k = a); ROW id = 1, k = 1 | ${mnemonic} deps ON /`,
        ['id ']
      );
    });

    it('uses the projected right-hand fields', async () => {
      const { assertSuggestions } = await setup();
      await assertSuggestions(`FROM index | ${mnemonic} (FROM index | KEEP booleanField) ON /`, [
        'booleanField ',
      ]);
    });

    it('suggests common fields for bare targets', async () => {
      const { assertSuggestions } = await setup();
      await assertSuggestions(`ROW booleanField = true, other = 1 | ${mnemonic} index ON /`, [
        'booleanField ',
      ]);
    });
  });

  type TestArgs = [
    string,
    Array<string | PartialSuggestionWithText>,
    string?,
    Parameters<typeof createCustomCallbackMocks>?,
  ];

  const _testSuggestionsFn = (
    { only, skip }: { only?: boolean; skip?: boolean } = {},
    statement: string,
    expected: Array<string | PartialSuggestionWithText>,
    triggerCharacter?: string,
    customCallbacksArgs: Parameters<typeof createCustomCallbackMocks> = [
      undefined,
      undefined,
      undefined,
    ]
  ) => {
    const testFn = only ? test.only : skip ? test.skip : test;
    testFn(statement, async () => {
      const callbackMocks = createCustomCallbackMocks(...customCallbacksArgs);
      const { assertSuggestions } = await setup();
      await assertSuggestions(statement, expected, { callbacks: callbackMocks, triggerCharacter });
    });
  };

  // Enrich the function to work with .only and .skip as regular test function
  //
  // DO NOT CHANGE THE NAME OF THIS FUNCTION WITHOUT ALSO CHANGING
  // THE LINTER RULE IN .oxlint/ban.mts
  //
  const testSuggestions = Object.assign(_testSuggestionsFn.bind(null, {}), {
    skip: (...args: TestArgs) => {
      return _testSuggestionsFn({ skip: true }, ...args);
    },
    only: (...args: TestArgs) => {
      return _testSuggestionsFn({ only: true }, ...args);
    },
  });

  const sourceCommands = esqlCommandRegistry.getSourceCommandNames();
  const visibleSourceCommands = sourceCommands.filter(
    (name) => !esqlCommandRegistry.getCommandByName(name)?.metadata.hidden
  );
  const headerCommands = esqlCommandRegistry
    .getAllCommands()
    .filter(({ metadata }) => metadata.type === 'header' && !metadata.hidden)
    .map(({ name }) => name);

  const getSourceAndHeaderCommands = () => {
    return [
      ...headerCommands.map((name) => name.toUpperCase() + ' '),
      ...visibleSourceCommands.map((name) => name.toUpperCase() + ' '),
    ];
  };

  const getNonSourceHeaderCommands = () => {
    return esqlCommandRegistry
      ?.getAllCommands()
      .filter(
        ({ name, metadata }) =>
          !sourceCommands.includes(name) && !headerCommands.includes(name) && !metadata.hidden
      )
      .map(({ name, metadata }) => {
        if (metadata.types && metadata.types.length) {
          const cmds: string[] = [];
          for (const type of metadata.types) {
            if (type.hidden) continue;
            const cmd = type.name.toUpperCase() + ' ' + name.toUpperCase() + ' ';
            cmds.push(cmd);
          }
          return cmds;
        } else {
          return name.toUpperCase() + ' ';
        }
      })
      .flat();
  };

  /** Suggestion text for commands that are only available when source is TS (requiresTimeseriesSource) */
  const getRequiresTimeseriesSourceSuggestionTexts = (): string[] =>
    esqlCommandRegistry
      .getAllCommands()
      .filter((c) => c.metadata?.requiresTimeseriesSource === true)
      .map((c) => c.name.toUpperCase() + ' ');

  /** Suggestion text for commands that have hiddenAfterCommands (not suggested when any of those commands appear in the pipeline) */
  const getCommandsWithHiddenAfterCommandsSuggestionTexts = (): string[] =>
    esqlCommandRegistry
      .getAllCommands()
      .filter((c) => (c.metadata?.hiddenAfterCommands?.length ?? 0) > 0)
      .map((c) => c.name.toUpperCase() + ' ');

  describe('New command', () => {
    const recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
      'FROM logs*',
      'dateField',
      'textField'
    );

    testSuggestions('/', [
      ...getSourceAndHeaderCommands(),
      ...mapRecommendedQueriesFromExtensions(editorExtensions.recommendedQueries),
      ...recommendedQuerySuggestions.map((q) => q.queryString),
    ]);
    const commands = getNonSourceHeaderCommands();
    const tsOnlySuggestionTexts = getRequiresTimeseriesSourceSuggestionTexts();
    const commandsAfterNonTsSource = commands.filter((c) => !tsOnlySuggestionTexts.includes(c));

    testSuggestions('from a | /', commandsAfterNonTsSource);
    testSuggestions('from a metadata _id | /', commandsAfterNonTsSource);
    testSuggestions('from a | eval col0 = a | /', commandsAfterNonTsSource);
    testSuggestions('from a metadata _id | eval col0 = a | /', commandsAfterNonTsSource);

    const promqlPipedQueries = [
      'PROMQL index=metrics (sum by (instance) rate(http_requests_total[5m])) | /',
      'PROMQL index=metrics sum by (instance) rate(http_requests_total[5m]) | /',
      'PROMQL index=metrics (rate(http_requests_total[5m])) | /',
      'PROMQL rate(http_requests_total[5m]) | /',
      'PROMQL index=metrics col0=(rate(http_requests_total[5m])) | /',
    ];

    promqlPipedQueries.forEach((query) => {
      testSuggestions(query, commandsAfterNonTsSource);
    });

    it.each(['PROMQL index=metrics (sum(/', 'PROMQL index=metrics col0=(sum(/'])(
      'does not treat parenthesized PromQL as an ES|QL subquery: %s',
      async (query) => {
        const { suggest: suggestFn } = await setup();

        await expect(suggestFn(query)).resolves.toBeDefined();
      }
    );
  });

  describe('command filtering by metadata (requiresTimeseriesSource, hiddenAfterCommands)', () => {
    const tsOnlySuggestionTexts = getRequiresTimeseriesSourceSuggestionTexts();
    const hiddenAfterCommandsSuggestionTexts = getCommandsWithHiddenAfterCommandsSuggestionTexts();

    it('does not suggest commands with requiresTimeseriesSource when source is not TS (e.g. after FROM)', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (await suggestFn('FROM index | /')).map((s) => s.text);
      for (const text of tsOnlySuggestionTexts) {
        expect(suggestedTexts).not.toContain(text);
      }
    });

    it('suggests commands with requiresTimeseriesSource when source is TS and cursor is after pipe', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (await suggestFn('TS index | /')).map((s) => s.text);
      for (const text of tsOnlySuggestionTexts) {
        expect(suggestedTexts).toContain(text);
      }
    });

    it('does not suggest commands with hiddenAfterCommands when a listed command is the previous command', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (await suggestFn('TS index | STATS x = count(*) | /')).map(
        (s) => s.text
      );
      for (const text of hiddenAfterCommandsSuggestionTexts) {
        expect(suggestedTexts).not.toContain(text);
      }
    });

    it('does not suggest commands with hiddenAfterCommands when a listed command appears anywhere in the pipeline', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (
        await suggestFn('TS index | STATS AVG(field1) | EVAL test = "hello" | /')
      ).map((s) => s.text);
      for (const text of hiddenAfterCommandsSuggestionTexts) {
        expect(suggestedTexts).not.toContain(text);
      }
    });
  });

  describe('LET named subqueries', () => {
    it.each([
      ['LET subquery0 =/', ['(FROM $0);', '(ROW $0);', '(TS $0);']],
      ['LET subquery0 =   /', ['(FROM $0);', '(ROW $0);', '(TS $0);']],
      ['LET subquery0 = /;', ['(FROM $0)', '(ROW $0)', '(TS $0)']],
    ])('suggests a subquery body after %s', async (query, expected) => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn(query);

      expect(suggestions.map(({ text }) => text)).toEqual(expect.arrayContaining(expected));
    });

    it.each([
      ['/', true],
      ['SET unmapped_fields = "LOAD"; /', true],
      ['LET a = (ROW x = 1);\n/', false],
    ])('respects header command order for %s', async (query, suggestsSet) => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (await suggestFn(query)).map(({ text }) => text);

      expect(suggestedTexts.includes('SET ')).toBe(suggestsSet);
      expect(suggestedTexts).toContain('LET ');
    });

    it.each([
      ['LET /', 'subquery0 = '],
      ['LET subquery0 = (ROW x = 1); LET /', 'subquery1 = '],
      ['LET subquery0 = (ROW x = 1); LET subquery1 = (ROW x = 2); LET /', 'subquery2 = '],
      ['LET subquery1 = (ROW x = 1); LET /', 'subquery0 = '],
    ])('suggests an unused binding name for %s', async (query, expected) => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn(query);

      expect(suggestions.map(({ text }) => text)).toEqual([expected]);
    });

    it('suggests in FROM only the LET bindings declared before the cursor', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (
        await suggestFn('LET first = (FROM index); LET second = (FROM /); FROM second')
      ).map((s) => s.text);

      expect(suggestedTexts).toContain('first');
      expect(suggestedTexts).not.toContain('second');
    });

    it('treats a LET binding name as a complete source', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (await suggestFn('LET first = (FROM index); FROM first/')).map(
        (s) => s.text
      );

      expect(suggestedTexts).toContain('first | ');
    });

    it('suggests a LET binding instead of the source with the same name', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn('LET index = (ROW x = 1); FROM /');

      expect(suggestions.filter(({ label }) => label === 'index')).toHaveLength(1);
    });
  });

  describe.each(['keep', 'drop'])('%s', (command) => {
    testSuggestions(`from a | ${command} /`, [...getFieldNamesByType('any')]);
    testSuggestions(`from a | ${command} keywordField, /`, [
      ...getFieldNamesByType('any').filter((name) => name !== 'keywordField'),
    ]);

    testSuggestions(
      `from a | ${command} keywordField,/`,
      [...getFieldNamesByType('any').filter((name) => name !== 'keywordField')],
      ','
    );

    testSuggestions(
      `from a_index | eval round(doubleField) + 1 | eval \`round(doubleField) + 1\` + 1 | eval \`\`\`round(doubleField) + 1\`\` + 1\` + 1 | eval \`\`\`\`\`\`\`round(doubleField) + 1\`\`\`\` + 1\`\` + 1\` + 1 | eval \`\`\`\`\`\`\`\`\`\`\`\`\`\`\`round(doubleField) + 1\`\`\`\`\`\`\`\` + 1\`\`\`\` + 1\`\` + 1\` + 1 | ${command} /`,
      [
        ...getFieldNamesByType('any'),
        '`round(doubleField) + 1`',
        '```round(doubleField) + 1`` + 1`',
        '```````round(doubleField) + 1```` + 1`` + 1`',
        '```````````````round(doubleField) + 1```````` + 1```` + 1`` + 1`',
        '```````````````````````````````round(doubleField) + 1```````````````` + 1```````` + 1```` + 1`` + 1`',
      ]
    );

    it('should not suggest already-used fields and user defined columns', async () => {
      const { suggest: suggestTest } = await setup();
      const getSuggestions = async (query: string, opts?: SuggestOptions) =>
        (await suggestTest(query, opts)).map((value) => value.text);

      expect(
        await getSuggestions('from a_index | EVAL foo = 1 | KEEP /', {
          callbacks: {
            getColumnsFor: () => [...fields, { name: 'foo', type: 'integer', userDefined: false }],
          },
        })
      ).toContain('foo');
      expect(
        await getSuggestions('from a_index | EVAL foo = 1 | KEEP foo, /', {
          callbacks: {
            getColumnsFor: () => [...fields, { name: 'foo', type: 'integer', userDefined: false }],
          },
        })
      ).not.toContain('foo');

      expect(await getSuggestions('from a_index | KEEP /')).toContain('doubleField');
      expect(await getSuggestions('from a_index | KEEP doubleField, /')).not.toContain(
        'doubleField'
      );
    });

    it('suggests generated STATS columns after inline WHERE filters', async () => {
      const { suggest: suggestTest } = await setup();
      const suggestions = await suggestTest(
        `FROM index | STATS COUNT() WHERE integerField > 0 | ${command} /`
      );
      const suggestionTexts = suggestions.map((value) => value.text);

      expect(suggestionTexts).toContain('`COUNT() WHERE integerField > 0`');
    });
  });

  // @TODO: get updated eval block from main
  describe('values suggestions', () => {
    testSuggestions('FROM "i/"', []);
    testSuggestions('FROM "index/"', []);
    testSuggestions('FROM "  a/"', []);
    testSuggestions('FROM "foo b/"', []);
    testSuggestions('FROM a | WHERE tags == " /"', [], ' ');
    testSuggestions('FROM a | WHERE tags == """ /"""', [], ' ');
    testSuggestions('FROM a | WHERE tags == "a/"', []);
    testSuggestions('FROM a | EVAL tags == " /"', [], ' ');
    testSuggestions('FROM a | EVAL tags == "a"/', []);
    testSuggestions('FROM a | STATS tags == " /"', [], ' ');
    testSuggestions('FROM a | STATS tags == "a/"', []);
    testSuggestions('FROM a | GROK "a/" "%{WORD:firstWord}"', []);
    testSuggestions('FROM a | DISSECT "a/" "%{WORD:firstWord}"', []);
  });

  describe('callbacks', () => {
    it('should send the columns query only for the from part', async () => {
      const callbackMocks = createCustomCallbackMocks(undefined, undefined, undefined);
      const statement = 'from index_b | drop keywordField | eval col0 = abs(doubleField) ';

      const triggerOffset = statement.lastIndexOf(' ');
      await suggest(statement, triggerOffset + 1, callbackMocks);
      expect(callbackMocks.getColumnsFor).toHaveBeenCalledWith({
        query: 'FROM index_b',
      });
    });
    it('should send the fields query aware of the location', async () => {
      const callbackMocks = createCustomCallbackMocks(undefined, undefined, undefined);
      const statement = 'from index_d | drop | eval col0 = abs(doubleField) ';
      const triggerOffset = statement.lastIndexOf('p') + 1; // drop <here>
      await suggest(statement, triggerOffset + 1, callbackMocks);
      expect(callbackMocks.getColumnsFor).toHaveBeenCalledWith({ query: 'FROM index_d' });
    });
    it('should send the columns query for the current subquery', async () => {
      const callbackMocks = createCustomCallbackMocks(undefined, undefined, undefined);
      const statement =
        'from outer_index | sort dateField desc | where coalesce(keywordField in (from inner_index | keep ';

      await suggest(statement, statement.length, callbackMocks);

      expect(callbackMocks.getColumnsFor).toHaveBeenCalledWith({ query: 'FROM inner_index' });
    });
    it.each([
      {
        context: 'inside a FROM subquery',
        source: 'logs-*',
        statement: 'LET selected = (FROM logs-* | KEEP message); FROM (FROM selected | WHERE /)',
      },
      {
        context: 'inside nested FROM subqueries',
        source: 'logs_nested-*',
        statement:
          'LET selected = (FROM logs_nested-* | KEEP message); FROM (FROM (FROM selected | WHERE /))',
      },
      {
        context: 'inside an IN subquery without leaking outer pipeline columns',
        source: 'logs_in-*',
        statement:
          'LET selected = (FROM logs_in-* | KEEP message); FROM selected | EVAL outer_only = 1 | WHERE message IN (FROM selected | WHERE /)',
      },
      {
        context: 'inside a later LET binding',
        source: 'logs_binding-*',
        statement:
          'LET base = (FROM logs_binding-* | KEEP message); LET selected = (FROM base | WHERE /); FROM selected',
      },
    ])(
      'resolves outer LET bindings when suggesting fields $context',
      async ({ source, statement }) => {
        const sourceFields: ESQLFieldWithMetadata[] = [
          { name: 'message', type: 'text', userDefined: false },
          { name: 'bytes', type: 'long', userDefined: false },
        ];
        const getColumnsFor = jest.fn(async (params?: { query: string }) =>
          params?.query === `FROM ${source}` ? sourceFields : []
        );
        const { suggest: suggestTest } = await setup();

        const suggestions = await suggestTest(statement, { callbacks: { getColumnsFor } });
        const labels = suggestions.map(({ label }) => label);

        expect(getColumnsFor).toHaveBeenCalledWith({ query: `FROM ${source}` });
        expect(getColumnsFor).not.toHaveBeenCalledWith({ query: 'FROM selected' });
        expect(labels).toContain('message');
        expect(labels).not.toContain('bytes');
        expect(labels).not.toContain('outer_only');
      }
    );
    it.each([
      ['EVAL incomplete assignment', 'FROM marker_eval_assignment | EVAL foo = 1, bar = '],
      ['EVAL function argument', 'FROM marker_eval_function | EVAL result = ROUND(doubleField, '],
      ['WHERE list value', 'FROM marker_where_list | WHERE integerField IN (1, '],
      ['STATS aggregation list', 'FROM marker_stats_agg | STATS total = SUM(integerField), '],
      [
        'STATS WHERE predicate',
        'FROM marker_stats_where | STATS MIN(integerField) WHERE integerField > ',
      ],
      ['RERANK ON field list', 'FROM marker_rerank_list | RERANK "search query" ON keywordField, '],
      [
        'LOOKUP JOIN ON condition list',
        'FROM marker_join_list | LOOKUP JOIN join_index ON textField, ',
      ],
    ])('should not send autocomplete markers in the columns query for %s', async (_, statement) => {
      const callbackMocks = createCustomCallbackMocks(undefined, undefined, undefined);

      await suggest(statement, statement.length, callbackMocks);

      const { getColumnsFor } = callbackMocks;
      if (!getColumnsFor) {
        throw new Error('Expected getColumnsFor callback to be defined');
      }
      const getColumnsForMock = getColumnsFor as jest.MockedFunction<typeof getColumnsFor>;

      expect(getColumnsForMock).toHaveBeenCalled();
      for (const [params] of getColumnsForMock.mock.calls) {
        if (!params) {
          throw new Error('Expected getColumnsFor to be called with query params');
        }

        expect(params.query).toEqual(expect.any(String));
        expect(params.query).not.toContain(EDITOR_MARKER);
      }
    });
  });

  /**
   * Monaco asks for suggestions in at least two different scenarios.
   * 1. When the user types a non-whitespace character (e.g. 'FROM k') - this is the Invoke trigger kind
   * 2. When the user types a character we've registered as a trigger character (e.g. ',') - this is the Trigger character trigger kind
   *
   * Historically we had good support for the trigger character trigger kind, but not for the Invoke trigger kind. That led
   * to bad experiences like a list of sources not showing up when the user types 'FROM kib'. There they had to delete "kib"
   * and press <space> to trigger suggestions via a trigger character.
   *
   * See https://microsoft.github.io/monaco-editor/typedoc/enums/languages.CompletionTriggerKind.html for more details
   */
  describe('Invoke trigger kind (all commands)', () => {
    // source command
    let recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
      'FROM logs*',
      'dateField',
      'textField'
    );
    testSuggestions('f/', [
      ...getSourceAndHeaderCommands().map(attachTriggerCommand),
      ...mapRecommendedQueriesFromExtensions(editorExtensions.recommendedQueries),
      ...recommendedQuerySuggestions.map((q) => q.queryString),
    ]);

    const commands = getNonSourceHeaderCommands();
    const tsOnlySuggestionTexts = getRequiresTimeseriesSourceSuggestionTexts();
    const commandsAfterNonTsSource = commands.filter((c) => !tsOnlySuggestionTexts.includes(c));

    // pipe command
    testSuggestions('FROM k | E/', commandsAfterNonTsSource);

    describe('function arguments', () => {
      // function argument
      testSuggestions('FROM kibana_sample_data_logs | EVAL TRIM(e/)', [
        ...getFieldNamesByType(['text', 'keyword']),
        ...getFunctionSignaturesByReturnType(
          Location.EVAL,
          ['text', 'keyword'],
          { scalar: true },
          undefined,
          ['trim']
        ),
      ]);

      // subsequent function argument
      const expectedDateDiff2ndArgSuggestions = [
        TIME_PICKER_SUGGESTION,
        ...TIME_SYSTEM_PARAMS.map((t) => `${t}, `),
        ...getFieldNamesByType(['date', 'date_nanos']).map((name) => `${name}, `),
        ...getFunctionSignaturesByReturnType(Location.EVAL, ['date', 'date_nanos'], {
          scalar: true,
        }).map((s) => ({
          ...s,
          text: `${s.text},`,
        })),
      ];
      testSuggestions('FROM a | EVAL DATE_DIFF("day", /)', expectedDateDiff2ndArgSuggestions);

      // trigger character case for comparison
      testSuggestions('FROM a | EVAL DATE_DIFF("day", /)', expectedDateDiff2ndArgSuggestions, ' ');
    });

    // FROM source
    testSuggestions(
      'FROM k/',
      ['k\n', 'index1', 'index2', ...views.map((v) => v.name), ...datasets.map((d) => d.name)],
      undefined,
      [
        ,
        [
          { name: 'index1', hidden: false },
          { name: 'index2', hidden: false },
        ],
      ]
    );

    // FROM source METADATA
    recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates('', 'dateField');
    testSuggestions('FROM index1 M/', ['METADATA ']);

    // FROM source METADATA field
    testSuggestions('FROM index1 METADATA _/', METADATA_FIELDS);

    // EVAL argument
    testSuggestions('FROM index1 | EVAL b/', [
      '= ',
      'col0 = ',
      ...getFieldNamesByType('any').map((name) => `${name} `),
      ...getFunctionSignaturesByReturnType(Location.EVAL, 'any', { scalar: true }),
    ]);

    testSuggestions('FROM index1 | EVAL col0 = f/', [
      ...getFieldNamesByType('any').map((name) => `${name} `),
      ...getFunctionSignaturesByReturnType(Location.EVAL, 'any', { scalar: true }),
    ]);

    // DISSECT field
    testSuggestions(
      'FROM index1 | DISSECT b/',
      getFieldNamesByType(ESQL_STRING_TYPES).map((name) => `${name} `)
    );

    // DROP (first field)
    testSuggestions('FROM index1 | DROP f/', [...getFieldNamesByType('any')]);

    // DROP (subsequent field)
    testSuggestions('FROM index1 | DROP field1, f/', [...getFieldNamesByType('any')]);

    // ENRICH policy
    testSuggestions(
      'FROM index1 | ENRICH p/',
      policies.map(({ name }) => getSafeInsertText(name) + ' ')
    );

    // ENRICH policy ON
    testSuggestions('FROM index1 | ENRICH policy O/', ['\n', 'ON ', 'WITH ', '| ']);

    // ENRICH policy ON field
    testSuggestions(
      'FROM index1 | ENRICH policy ON f/',
      getFieldNamesByType('any').map((name) => `${name} `)
    );

    // ENRICH policy WITH policyfield
    testSuggestions('FROM index1 | ENRICH policy WITH v/', [
      'col0 = ',
      ...getPolicyFields('policy'),
    ]);

    testSuggestions('FROM index1 | ENRICH policy WITH \tv/', [
      'col0 = ',
      ...getPolicyFields('policy'),
    ]);

    // GROK field
    testSuggestions(
      'FROM index1 | GROK f/',
      getFieldNamesByType(ESQL_STRING_TYPES).map((field) => `${field} `),
      undefined
    );

    // KEEP (first field)
    testSuggestions('FROM index1 | KEEP f/', [...getFieldNamesByType('any')]);

    // KEEP (subsequent fields)
    testSuggestions('FROM index1 | KEEP booleanField, f/', [
      ...getFieldNamesByType('any').filter((name) => name !== 'booleanField'),
    ]);

    // LIMIT argument
    testSuggestions('FROM a | LIMIT 1/', ['10 ', '100 ', '1000 ']);

    // MV_EXPAND field
    testSuggestions(
      'FROM index1 | MV_EXPAND f/',
      getFieldNamesByType('any').map((name) => `${name} `)
    );

    // RENAME field
    testSuggestions('FROM index1 | RENAME f/', [
      'col0 = ',
      ...getFieldNamesByType('any').map((name) => `${name} `),
    ]);

    // RENAME field AS
    testSuggestions('FROM index1 | RENAME field A/', ['AS ']);

    // STATS argument
    testSuggestions('FROM index1 | STATS f/', [
      'col0 = ',
      'BY ',
      ...getFunctionSignaturesByReturnType(Location.STATS, 'any', {
        scalar: true,
        agg: true,
        grouping: true,
      }),
    ]);

    // STATS argument BY
    testSuggestions('FROM index1 | STATS AVG(doubleField) B/', [
      '\n',
      'WHERE ',
      'BY ',
      ', ',
      '| ',
      ...getFunctionSignaturesByReturnType(
        Location.STATS,
        'any',
        { operators: true, skipAssign: true },
        ['double']
      ),
    ]);

    // STATS argument BY expression
    testSuggestions('FROM index1 | STATS field BY f/', [
      'col0 = ',
      { ...getDateHistogramCompletionItem(), sortText: '0000' },
      ...getFunctionSignaturesByReturnType(Location.STATS, 'any', { grouping: true, scalar: true }),
      ...getFieldNamesByType('any'),
    ]);

    // WHERE argument
    testSuggestions('FROM index1 | WHERE f/', [
      ...getFieldNamesByType('any').map((field) => `${field} `),
      ...getFunctionSignaturesByReturnType(Location.WHERE, 'any', { scalar: true }),
    ]);

    // WHERE argument comparison
    testSuggestions('FROM index1 | WHERE keywordField i/', [
      ': $0',
      ...getFunctionSignaturesByReturnType(
        Location.WHERE,
        'boolean',
        {
          operators: true,
          skipAssign: true,
        },
        ['keyword'],
        ['and', 'or', 'not']
      ),
    ]);

    // WHERE function <suggest>
    testSuggestions('FROM index1 | WHERE ABS(integerField) i/', [
      ': $0',
      ...getFunctionSignaturesByReturnType(
        Location.WHERE,
        'any',
        {
          operators: true,
          skipAssign: true,
        },
        ['integer'],
        ['and', 'or', 'not']
      ),
    ]);
  });

  describe('advancing the cursor and opening the suggestion menu automatically ✨', () => {
    /**
     * NOTE: Monaco uses an Invoke trigger kind when the show suggestions action is triggered (e.g. accepting the "FROM" suggestion)
     */

    const attachAsSnippet = (s: PartialSuggestionWithText): PartialSuggestionWithText => ({
      ...s,
      asSnippet: true,
    });
    let recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
      'FROM logs*',
      'dateField',
      'textField'
    );
    // Source command
    testSuggestions('F/', [
      ...getSourceAndHeaderCommands().map(attachTriggerCommand),
      ...mapRecommendedQueriesFromExtensions(editorExtensions.recommendedQueries),
      ...recommendedQuerySuggestions.map((q) => q.queryString),
    ]);

    const commands = getNonSourceHeaderCommands();
    const tsOnlySuggestionTexts = getRequiresTimeseriesSourceSuggestionTexts();
    const commandsAfterNonTsSource = commands.filter((c) => !tsOnlySuggestionTexts.includes(c));
    // Pipe command
    testSuggestions(
      'FROM a | E/',
      commandsAfterNonTsSource.map((name) => attachTriggerCommand(name))
    );

    describe('function arguments', () => {
      // literalSuggestions parameter
      const dateDiffFirstParamSuggestions =
        scalarFunctionDefinitions.find(({ name }) => name === 'date_diff')?.signatures[0]
          .params?.[0].hint?.allowedValues ?? [];
      testSuggestions(
        'FROM a | EVAL DATE_DIFF(/)',
        dateDiffFirstParamSuggestions.map((s) => `"${s}", `).map(attachTriggerCommand)
      );

      // field parameter

      const expectedStringSuggestionsWhenMoreArgsAreNeeded = [
        ...getFieldNamesByType(ESQL_STRING_TYPES)
          .map((field) => `${field}, `)
          .map(attachTriggerCommand),
        ...getFunctionSignaturesByReturnType(
          Location.EVAL,
          ESQL_STRING_TYPES,
          { scalar: true },
          undefined,
          ['replace']
        ).map((s) => ({
          ...s,
          text: `${s.text},`,
        })),
      ];

      testSuggestions('FROM a | EVAL REPLACE(/)', expectedStringSuggestionsWhenMoreArgsAreNeeded);

      // subsequent parameter
      testSuggestions(
        'FROM a | EVAL REPLACE(keywordField, /)',
        expectedStringSuggestionsWhenMoreArgsAreNeeded
      );

      // final parameter — should not advance!
      testSuggestions('FROM a | EVAL REPLACE(keywordField, keywordField, /)', [
        ...getFieldNamesByType(ESQL_STRING_TYPES).map((field) => ({
          text: field,
        })),
        ...getFunctionSignaturesByReturnType(
          Location.EVAL,
          ESQL_STRING_TYPES,
          { scalar: true },
          undefined,
          ['replace']
        ),
      ]);

      // Trigger character because this is how it will actually be... the user will press
      // space-bar... this may change if we fix the tokenization of timespan literals
      // such that "2 days" is a single monaco token
      testSuggestions(
        'FROM a | EVAL DATE_TRUNC(2 /)',
        [...timeUnitsToSuggest.map((s) => `${s.name}, `).map(attachTriggerCommand), ','],
        ' '
      );
    });

    recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
      '',
      'dateField',
      'textField'
    );

    // PIPE (|)
    testSuggestions('FROM a /', [
      '\n',
      attachTriggerCommand('| '),
      ',',
      attachTriggerCommand('METADATA '),
      ...recommendedQuerySuggestions.map((q) => q.queryString),
    ]);

    // Assignment
    testSuggestions(`FROM a | ENRICH policy on b with /`, [
      attachTriggerCommand('col0 = '),
      ...getPolicyFields('policy'),
    ]);

    // FROM source
    describe('sources', () => {
      testSuggestions(
        'FROM /',
        [
          withAutoSuggest({ text: '(FROM $0)' } as ISuggestionItem),
          withAutoSuggest({ text: '(ROW $0)' } as ISuggestionItem),
          withAutoSuggest({ text: '(TS $0)' } as ISuggestionItem),
          'index1',
          'index2',
          ...views.map((v) => v.name),
          ...datasets.map((d) => d.name),
        ],
        undefined,
        [
          ,
          [
            { name: 'index1', hidden: false },
            { name: 'index2', hidden: false },
          ],
        ]
      );

      testSuggestions(
        'FROM index/',
        [
          'index\n',
          withAutoSuggest({ text: 'index1' } as ISuggestionItem),
          withAutoSuggest({ text: 'index2' } as ISuggestionItem),
          ...views.map((v) => withAutoSuggest({ text: v.name } as ISuggestionItem)),
          ...datasets.map((d) => withAutoSuggest({ text: d.name } as ISuggestionItem)),
        ],
        undefined,
        [
          ,
          [
            { name: 'index1', hidden: false },
            { name: 'index2', hidden: false },
          ],
        ]
      );
      recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
        '',
        'dateField',
        'textField'
      );

      testSuggestions(
        'FROM index1/',
        [
          'index1\n',
          withAutoSuggest({
            text: 'index1 | ',
            filterText: 'index1',
          } as ISuggestionItem),
          withAutoSuggest({
            text: 'index1, ',
            filterText: 'index1',
          } as ISuggestionItem),
          withAutoSuggest({
            text: 'index1 METADATA ',
            filterText: 'index1',
          } as ISuggestionItem),
          ...recommendedQuerySuggestions.map((q) => `index1${q.queryString}`),
        ],
        undefined,
        [
          ,
          [
            { name: 'index1', hidden: false },
            { name: 'index2', hidden: false },
          ],
        ]
      );

      recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
        '',
        'dateField',
        'textField'
      );
      testSuggestions(
        'FROM index1, index2/',
        [
          'index2\n',
          withAutoSuggest({ text: '(FROM $0)' } as ISuggestionItem),
          withAutoSuggest({ text: '(ROW $0)' } as ISuggestionItem),
          withAutoSuggest({ text: '(TS $0)' } as ISuggestionItem),
          withAutoSuggest({ text: 'index2 | ', filterText: 'index2' } as ISuggestionItem),
          withAutoSuggest({ text: 'index2, ', filterText: 'index2' } as ISuggestionItem),
          withAutoSuggest({ text: 'index2 METADATA ', filterText: 'index2' } as ISuggestionItem),
          ...recommendedQuerySuggestions.map((q) => `index2${q.queryString}`),
        ],
        undefined,
        [
          ,
          [
            { name: 'index1', hidden: false },
            { name: 'index2', hidden: false },
          ],
        ]
      );

      // This is a source name that contains a special character
      // meaning that Monaco by default will only set the replacement
      // range to cover "bar" and not "foo$bar". We have to make sure
      // we're setting it ourselves.
      recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
        '',
        'dateField',
        'textField'
      );
      testSuggestions(
        'FROM foo$bar/',
        [
          'foo$bar\n',
          withAutoSuggest({
            text: 'foo$bar | ',
            filterText: 'foo$bar',
            rangeToReplace: { start: 5, end: 12 },
          } as ISuggestionItem),
          withAutoSuggest({
            text: 'foo$bar, ',
            filterText: 'foo$bar',
            rangeToReplace: { start: 5, end: 12 },
          } as ISuggestionItem),
          withAutoSuggest({
            text: 'foo$bar METADATA ',
            filterText: 'foo$bar',
            rangeToReplace: { start: 5, end: 12 },
          } as ISuggestionItem),
          ...recommendedQuerySuggestions.map((q) => `foo$bar${q.queryString}`),
        ],
        undefined,
        [, [{ name: 'foo$bar', hidden: false }]]
      );

      // This is an identifier that matches multiple sources
      recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
        '',
        'dateField',
        'textField'
      );
      testSuggestions(
        'FROM i*/',
        [
          'i*\n',
          withAutoSuggest({ text: 'i* | ', filterText: 'i*' } as ISuggestionItem),
          withAutoSuggest({ text: 'i*, ', filterText: 'i*' } as ISuggestionItem),
          withAutoSuggest({
            text: 'i* METADATA ',
            filterText: 'i*',
          } as ISuggestionItem),
          ...recommendedQuerySuggestions.map((q) => `i*${q.queryString}`),
        ],
        undefined,
        [
          ,
          [
            { name: 'index1', hidden: false },
            { name: 'index2', hidden: false },
          ],
        ]
      );
    });

    recommendedQuerySuggestions = getRecommendedQueriesSuggestionsFromTemplates(
      '',
      'dateField',
      'textField'
    );
    // FROM source METADATA
    testSuggestions('FROM index1 M/', [attachTriggerCommand('METADATA ')]);

    describe('ENRICH', () => {
      testSuggestions(
        'FROM a | ENRICH /',
        policies.map((p) => `${getSafeInsertText(p.name)} `).map(attachTriggerCommand)
      );
      testSuggestions(
        'FROM a | ENRICH pol/',
        policies
          .map((p) => `${getSafeInsertText(p.name)} `)
          .map(attachTriggerCommand)
          .map((s) => ({ ...s, rangeToReplace: { start: 16, end: 19 } }))
      );
      testSuggestions('FROM a | ENRICH policy /', [
        '\n',
        ...['ON ', 'WITH ', '| '].map(attachTriggerCommand),
      ]);

      testSuggestions(
        'FROM a | ENRICH policy ON /',
        getFieldNamesByType('any')
          .map((name) => `${name} `)
          .map(attachTriggerCommand)
      );
      testSuggestions('FROM a | ENRICH policy ON @timestamp /', [
        '\n',
        ...['WITH ', '| '].map(attachTriggerCommand),
      ]);
      // nothing fancy with this field list
      testSuggestions('FROM a | ENRICH policy ON @timestamp WITH /', [
        'col0 = ',
        ...getPolicyFields('policy'),
      ]);
      describe('replacement range', () => {
        testSuggestions('FROM a | ENRICH policy ON @timestamp WITH othe/', [
          'col0 = ',
          ...getPolicyFields('policy').map((name) => ({
            text: name,
            rangeToReplace: { start: 42, end: 46 },
          })),
        ]);
        testSuggestions(
          'FROM a | ENRICH policy ON @timestamp WITH col0 = othe/',
          getPolicyFields('policy').map((name) => ({
            text: name,
            rangeToReplace: { start: 49, end: 53 },
          }))
        );
      });
    });

    // LIMIT number
    testSuggestions('FROM a | LIMIT /', ['10 ', '100 ', '1000 '].map(attachTriggerCommand));

    // STATS argument
    testSuggestions(
      'FROM a | STATS /',
      [
        'BY ',
        'col0 = ',
        ...getFunctionSignaturesByReturnType(Location.STATS, 'any', {
          scalar: true,
          agg: true,
          grouping: true,
        })
          .map(attachAsSnippet)
          .map(attachParameterHelperCommand),
      ].map(attachTriggerCommand)
    );

    // STATS argument BY
    testSuggestions('FROM a | STATS AVG(integerField) /', [
      '\n',
      ', ',
      attachTriggerCommand('WHERE '),
      attachTriggerCommand('BY '),
      attachTriggerCommand('| '),
      ...getFunctionSignaturesByReturnType(
        Location.STATS,
        'any',
        {
          operators: true,
          skipAssign: true,
        },
        ['integer']
      ),
    ]);

    // STATS argument BY field
    const allByCompatibleFunctions = getFunctionSignaturesByReturnType(
      Location.STATS,
      'any',
      {
        scalar: true,
        grouping: true,
      },
      undefined,
      undefined,
      'by'
    );
    testSuggestions('FROM a | STATS AVG(numberField) BY /', [
      { ...getDateHistogramCompletionItem(), sortText: '0000' },
      attachTriggerCommand('col0 = '),
      ...getFieldNamesByType('any').map(attachTriggerCommand),
      ...allByCompatibleFunctions,
    ]);

    // STATS argument BY assignment (checking field suggestions)
    testSuggestions('FROM a | STATS AVG(numberField) BY col0 = /', [
      { ...getDateHistogramCompletionItem(), sortText: '0000' },
      ...getFieldNamesByType('any').map(attachTriggerCommand),
      ...allByCompatibleFunctions,
    ]);

    // WHERE argument (field suggestions)
    testSuggestions('FROM a | WHERE /', [
      ...getFieldNamesByType('any')
        .map((field) => `${field} `)
        .map(attachTriggerCommand),
      ...getFunctionSignaturesByReturnType(Location.WHERE, 'any', { scalar: true }).map(
        attachAsSnippet
      ),
    ]);

    // WHERE argument comparison (keyword fields get only string operators)
    testSuggestions('FROM a | WHERE keywordField /', [
      ': $0',
      ...getFunctionSignaturesByReturnType(
        Location.WHERE,
        'boolean',
        {
          operators: true,
          skipAssign: true,
        },
        ['keyword']
      ).map((s) => (s.text.toLowerCase().includes('null') ? s : attachTriggerCommand(s))),
    ]);

    describe('field lists', () => {
      describe('METADATA <field>', () => {
        // METADATA field
        testSuggestions('FROM a METADATA /', METADATA_FIELDS.map(attachTriggerCommand));
        testSuggestions('FROM a METADATA _i/', METADATA_FIELDS.map(attachTriggerCommand));
        testSuggestions(
          'FROM a METADATA _id/',
          [
            { filterText: '_id', text: '_id, ' },
            { filterText: '_id', text: '_id | ' },
          ].map(attachTriggerCommand)
        );
        testSuggestions(
          'FROM a METADATA _id, /',
          METADATA_FIELDS.filter((field) => field !== '_id').map(attachTriggerCommand)
        );
        testSuggestions(
          'FROM a METADATA _id, _ignored/',
          [
            { filterText: '_ignored', text: '_ignored, ' },
            { filterText: '_ignored', text: '_ignored | ' },
          ].map(attachTriggerCommand)
        );
        // comma if there's even one more field
        testSuggestions('FROM a METADATA _id, _ignored, _index, _source/', [
          withAutoSuggest({
            filterText: '_source',
            text: '_source | ',
          } as ISuggestionItem),
          withAutoSuggest({
            filterText: '_source',
            text: '_source, ',
          } as ISuggestionItem),
        ]);
        // no comma if there are no more fields
        testSuggestions(
          'FROM a METADATA _id, _ignored, _index, _source, _index_mode, _score, _size, _slice, _name, _class, _version/',
          [
            withAutoSuggest({
              filterText: '_version',
              text: '_version | ',
            } as ISuggestionItem),
          ]
        );
      });

      describe.each(['KEEP', 'DROP'])('%s <field>', (commandName) => {
        // KEEP field
        testSuggestions(`FROM a | ${commandName} /`, [
          ...getFieldNamesByType('any').map(attachTriggerCommand),
        ]);
        testSuggestions(`FROM a | ${commandName} d/`, [
          ...getFieldNamesByType('any')
            .map<PartialSuggestionWithText>((text) => ({
              text,
              rangeToReplace: { start: 14, end: 15 },
            }))
            .map(attachTriggerCommand),
        ]);
        testSuggestions(`FROM a | ${commandName} doubleFiel/`, [
          ...getFieldNamesByType('any').map(attachTriggerCommand),
        ]);
        testSuggestions(
          `FROM a | ${commandName} doubleField/`,
          ['doubleField\n', 'doubleField, ', 'doubleField | ']
            .map((text) => ({
              text,
              filterText: 'doubleField',
              rangeToReplace: { start: 14, end: 25 },
            }))
            .map(attachTriggerCommand)
        );
        // testSuggestions('FROM a | KEEP doubleField /', ['| ', ',']);
        // // Let's get funky with the field names
        // testSuggestions(
        //   `FROM b | ${commandName} @timestamp/`,
        //   ['@timestamp, ', '@timestamp | ']
        //     .map((text) => ({
        //       text,
        //       filterText: '@timestamp',
        //       rangeToReplace: { start: 14, end: 24 },
        //     }))
        //     .map(attachTriggerCommand),
        //   undefined,
        //   [
        //     [
        //       { name: '@timestamp', type: 'date' },
        //       { name: 'utc_stamp', type: 'date' },
        //     ],
        //   ]
        // );
        // testSuggestions(
        //   `FROM c | ${commandName} foo.bar/`,
        //   ['foo.bar, ', 'foo.bar | ']
        //     .map((text) => ({
        //       text,
        //       filterText: 'foo.bar',
        //       rangeToReplace: { start: 14, end: 21 },
        //     }))
        //     .map(attachTriggerCommand),
        //   undefined,
        //   [
        //     [
        //       { name: 'foo.bar', type: 'double' },
        //       { name: 'baz', type: 'date' },
        //     ],
        //   ]
        // );

        // describe('escaped field names', () => {
        //   testSuggestions(
        //     `FROM c | ${commandName} \`foo.bar\`/`,
        //     ['`foo.bar`, ', '`foo.bar` | '],
        //     undefined,
        //     [
        //       [
        //         { name: 'foo.bar', type: 'double' },
        //         { name: 'baz', type: 'date' }, // added so that we get a comma suggestion
        //       ],
        //     ]
        //   );
        //   testSuggestions(
        //     `FROM d | ${commandName} \`foo\`\`\`\`bar\`\`baz\`/`,
        //     ['`foo````bar``baz`, ', '`foo````bar``baz` | '],
        //     undefined,
        //     [
        //       [
        //         { name: 'foo``bar`baz', type: 'double' },
        //         { name: 'baz', type: 'date' }, // added so that we get a comma suggestion
        //       ],
        //     ]
        //   );
        //   testSuggestions(`FROM a | ${commandName} \`any#Char$Field\`/`, [
        //     '`any#Char$Field`, ',
        //     '`any#Char$Field` | ',
        //   ]);
        //   // @todo enable this test when we can use AST to support this case
        //   testSuggestions.skip(
        //     `FROM a | ${commandName} \`foo\`.\`bar\`/`,
        //     ['`foo`.`bar`, ', '`foo`.`bar` | '],
        //     undefined,
        //     [[{ name: 'foo.bar', type: 'double' }]]
        //   );
        // });

        // // Subsequent fields
        // testSuggestions(
        //   `FROM a | ${commandName} doubleField, dateFiel/`,
        //   getFieldNamesByType('any')
        //     .filter((s) => s !== 'doubleField')
        //     .map(attachTriggerCommand)
        // );
        // testSuggestions(`FROM a | ${commandName} doubleField, dateField/`, [
        //   'dateField, ',
        //   'dateField | ',
        // ]);

        // // out of fields
        // testSuggestions(
        //   `FROM e | ${commandName} doubleField, dateField/`,
        //   ['dateField | '],
        //   undefined,
        //   [
        //     [
        //       { name: 'doubleField', type: 'double' },
        //       { name: 'dateField', type: 'date' },
        //     ],
        //   ]
        // );
      });
    });
  });

  describe('IN operator with lists', () => {
    testSuggestions('FROM a | WHERE integerField IN (doubleField /', [{ text: ',' }]);
    testSuggestions('FROM index | WHERE integerField IN (1, 2) /', ['\n', 'AND $0', 'OR $0', '| ']);

    it('suggests expressions inside an incomplete multi-column tuple', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn('FROM index | WHERE (keywordField, /');
      const labels = suggestions.map(({ label }) => label);

      expect(suggestions.some(({ kind }) => kind === 'Variable')).toBe(true);
      expect(suggestions.some(({ kind }) => kind === 'Function')).toBe(true);
      sourceCommands.forEach((command) => expect(labels).not.toContain(command.toUpperCase()));
    });

    testSuggestions('FROM index | WHERE (keywordField, textField) /', ['IN $0', 'NOT IN $0']);

    it('keeps standard operators after a parenthesized single-column expression', async () => {
      const { suggest: suggestFn } = await setup();
      const labels = (await suggestFn('FROM index | WHERE (keywordField) /')).map(
        ({ label }) => label
      );

      expect(labels).toEqual(expect.arrayContaining(['==', 'IN']));
      expect(labels).not.toContain(',');
    });

    it('suggests a comma alongside operators inside a parenthesized expression', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn('FROM index | WHERE (keywordField /)');
      const labels = suggestions.map(({ label }) => label);
      const commaSuggestion = suggestions.find(({ label }) => label === ',');

      expect(labels).toEqual(expect.arrayContaining([',', '==', 'IN']));
      expect(commaSuggestion?.command?.id).toBe('editor.action.triggerSuggest');
    });

    it('suggests a comma after a complete tuple item', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn('FROM index | WHERE (keywordField, textField /)');
      const commaSuggestion = suggestions.find(({ label }) => label === ',');

      expect(commaSuggestion?.command?.id).toBe('editor.action.triggerSuggest');
    });

    it('keeps tuple operators while typing their prefix', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn('FROM index | WHERE (keywordField, textField) I/');
      const labels = suggestions.map(({ label }) => label);

      expect(labels).toContain('IN');
      sourceCommands.forEach((command) => expect(labels).not.toContain(command.toUpperCase()));
    });

    it.each(['IN', 'NOT IN'])('suggests right-hand operands after tuple %s', async (operator) => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn(
        `FROM index | WHERE (keywordField, textField, integerField) ${operator} /`
      );

      expect(suggestions.map(({ text }) => text).sort()).toEqual(
        ['($0)', '(FROM $0)', '(ROW $0)', '(TS $0)'].sort()
      );
    });

    testSuggestions('FROM index | WHERE (keywordField, textField) IN (/)', [
      'FROM ',
      'ROW ',
      'TS ',
    ]);

    testSuggestions('FROM index | WHERE doubleField IN (ROW /)', [
      'col0 = ',
      ...getFunctionSignaturesByReturnType(Location.ROW, 'any', { scalar: true }),
    ]);

    testSuggestions(
      'FROM kibana_sample_data_logs | WHERE agent NOT IN (FROM kibana_sample_data_logs)/',
      ['\n', 'AND $0', 'OR $0', '| ']
    );

    it.each([
      ['CASE', 'FROM index | WHERE CASE(doubleField IN /'],
      ['COALESCE', 'FROM index | WHERE COALESCE(doubleField IN /'],
      ['EVAL CASE', 'FROM index | EVAL col0 = CASE(doubleField IN /'],
      ['EVAL COALESCE', 'FROM index | EVAL col0 = COALESCE(doubleField IN /'],
      ['STATS WHERE', 'FROM index | STATS COUNT(*) WHERE doubleField IN /'],
      ['INLINE STATS WHERE', 'FROM index | INLINE STATS COUNT(*) WHERE doubleField IN /'],
    ])('suggests subqueries inside %s', async (_, query) => {
      const { suggest: suggestFn } = await setup();
      const suggestedTexts = (await suggestFn(query)).map(({ text }) => text);

      expect(suggestedTexts).toEqual(expect.arrayContaining(['(FROM $0)', '(ROW $0)', '(TS $0)']));
    });

    it.each([
      ['CASE', 'FROM index | WHERE CASE(doubleField IN (FROM /), true, false)'],
      ['COALESCE', 'FROM index | WHERE COALESCE(doubleField IN (FROM /), false)'],
      [
        'nested CASE and COALESCE',
        'FROM index | WHERE CASE(COALESCE(doubleField IN (FROM /), false), true, false)',
      ],
      [
        'nested COALESCE calls',
        'FROM index | WHERE COALESCE(COALESCE(doubleField IN (FROM /), false), false)',
      ],
      [
        'a non-condition CASE argument',
        'FROM index | WHERE CASE(booleanField, doubleField IN (FROM /), false)',
      ],
      [
        'a non-first COALESCE argument',
        'FROM index | WHERE COALESCE(false, doubleField IN (FROM /))',
      ],
      [
        'COALESCE inside a FROM subquery',
        'FROM index, (TS timeseries_index | WHERE COALESCE(doubleField IN (FROM /)))',
      ],
      ['EVAL CASE', 'FROM index | EVAL col0 = CASE(doubleField IN (FROM /), true, false)'],
      ['STATS WHERE', 'FROM index | STATS COUNT(*) WHERE doubleField IN (FROM /)'],
      ['INLINE STATS WHERE', 'FROM index | INLINE STATS COUNT(*) WHERE doubleField IN (FROM /)'],
    ])('suggests sources inside an IN subquery nested in %s', async (_, query) => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn(query);
      const suggestedTexts = suggestions.map(({ text }) => text);

      expect(suggestedTexts).toEqual(expect.arrayContaining(['index', 'otherIndex']));
      expect(suggestedTexts.some((text) => text.trim() === 'doubleField')).toBe(false);
    });
  });

  describe('STATS BY columns are scoped to the command that defines them', () => {
    it('suggests a subquery STATS BY column inside its aggregation without leaking the outer BY column', async () => {
      const { suggest: suggestFn } = await setup();
      const suggestions = await suggestFn(
        'FROM index | STATS COUNT() WHERE keywordField IN (FROM index | STATS VALUES(/) BY agent = keywordField) BY abc = keywordField'
      );
      const labels = suggestions.map(({ label }) => label);

      // The subquery's own BY column is in scope for its aggregation expression.
      expect(labels).toContain('agent');
      // The outer query's BY column must not leak into the subquery.
      expect(labels).not.toContain('abc');
    });
  });

  describe('ROW operator expressions', () => {
    testSuggestions('ROW col0 = ABS(/)', [
      ...getFunctionSignaturesByReturnType(
        Location.ROW,
        [...ESQL_COMMON_NUMERIC_TYPES, 'unsigned_long'],
        { scalar: true },
        undefined,
        ['abs']
      ),
    ]);
  });

  describe('Replacement ranges are attached when needed', () => {
    testSuggestions('FROM a | WHERE doubleField IS NOT N/', [
      { text: 'IS NOT NULL', rangeToReplace: { start: 27, end: 35 } },
    ]);
    testSuggestions('FROM a | WHERE doubleField IS N/', [
      { text: 'IS NOT NULL', rangeToReplace: { start: 27, end: 31 } },
      { text: 'IS NULL', rangeToReplace: { start: 27, end: 31 } },
    ]);
    testSuggestions('FROM a | EVAL doubleField IS NOT N/', [
      { text: 'IS NOT NULL', rangeToReplace: { start: 26, end: 34 } },
    ]);

    describe('dot-separated field names', () => {
      testSuggestions(
        'FROM index_a | KEEP field.nam/',
        [{ text: 'field.name', rangeToReplace: { start: 20, end: 29 } }],
        undefined,
        [[{ name: 'field.name', type: 'double', userDefined: false }]]
      );
      // multi-line
      testSuggestions(
        'FROM index_a\n| KEEP field.nam/',
        [{ text: 'field.name', rangeToReplace: { start: 20, end: 29 } }],
        undefined,
        [[{ name: 'field.name', type: 'double', userDefined: false }]]
      );
      // triple separator
      testSuggestions(
        'FROM index_c\n| KEEP field.name.f/',
        [{ text: 'field.name.foo', rangeToReplace: { start: 20, end: 32 } }],
        undefined,
        [[{ name: 'field.name.foo', type: 'double', userDefined: false }]]
      );
      testSuggestions(
        'FROM numeric_index | KEEP /',
        [{ text: 'system.cpu.load_average.`1`' }],
        undefined,
        [
          [{ name: 'system.cpu.load_average.1', type: 'double', userDefined: false }],
          [{ name: 'numeric_index', hidden: false }],
        ]
      );
      testSuggestions(
        'FROM numeric_index | EVAL system.cpu.load_average.`1` < 0 | KEEP /',
        [{ text: '`system.cpu.load_average.``1`` < 0`' }, { text: 'system.cpu.load_average.`1`' }],
        undefined,
        [
          [{ name: 'system.cpu.load_average.1', type: 'double', userDefined: false }],
          [{ name: 'numeric_index', hidden: false }],
        ]
      );
      testSuggestions(
        'FROM index_a | EVAL field.name > 0 | KEEP /',
        [{ text: '`field.name > 0`' }, { text: 'field.name' }],
        undefined,
        [
          [{ name: 'field.name', type: 'double', userDefined: false }],
          [{ name: 'index_a', hidden: false }],
        ]
      );
      // whitespace — we can't support this case yet because
      // we are relying on string checking instead of the AST :(
      testSuggestions.skip(
        'FROM index_a | KEEP field . n/',
        [{ text: 'field . name', rangeToReplace: { start: 14, end: 22 } }],
        undefined,
        [[{ name: 'field.name', type: 'double', userDefined: false }]]
      );
    });
  });

  describe('Unmmapped fields', () => {
    describe('should suggest unmapped field after its first usage if unmapped is LOAD or NULLIFY', () => {
      testSuggestions('SET unmapped_fields = "LOAD"; FROM a | WHERE unmappedField > 0 | KEEP /', [
        ...getFieldNamesByType('any'),
        { text: 'unmappedField' },
      ]);
      testSuggestions(
        'SET unmapped_fields = "NULLIFY"; FROM a | WHERE unmappedField > 0 | KEEP /',
        [...getFieldNamesByType('any'), { text: 'unmappedField' }]
      );
    });
    describe('should not suggest unmapped field after its first usage if unmapped is FAIL', () => {
      testSuggestions('SET unmapped_fields = "FAIL"; FROM a | WHERE unmappedField > 0 | KEEP /', [
        ...getFieldNamesByType('any'),
      ]);
    });
    describe('unmapped fields should be considered in columnsAfter methods', () => {
      // Don't suggest unmappedField because it was dropped
      testSuggestions(
        'SET unmapped_fields = "LOAD"; FROM a | WHERE unmappedField > 0|  DROP unmappedField | KEEP /',
        [...getFieldNamesByType('any')]
      );
      // Suggest only the unmappedField because it was kept
      testSuggestions(
        'SET unmapped_fields = "LOAD"; FROM a | WHERE unmappedField > 0|  KEEP unmappedField | KEEP /',
        [{ text: 'unmappedField' }]
      );
      // Don't suggest unmappedField because STATS destroyed all fields
      testSuggestions(
        'SET unmapped_fields = "LOAD"; FROM a | WHERE unmappedField > 0 | STATS col0 = AVG(3) | KEEP /',
        [{ text: 'col0' }]
      );
    });
  });
});
