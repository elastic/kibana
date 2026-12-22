/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { mockContext } from '../../../__tests__/commands/context_fixtures';
import { setup } from '../../../language/validation/__tests__/helpers';
import { validateQuery } from '../../../language/validation/validation';
import { validate } from './validate';
import { expectErrors } from '../../../__tests__/commands/validation';

const joinExpectErrors = (query: string, expectedErrors: string[], context = mockContext) => {
  return expectErrors(query, expectedErrors, context, 'join', validate);
};

describe('JOIN Validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
  describe('<LEFT | RIGHT | LOOKUP> JOIN <index> [ AS <alias> ] ON <condition> [, <condition> [, ...]]', () => {
    describe('... <index> ...', () => {
      test('validates the most basic query', () => {
        joinExpectErrors('FROM index | LEFT JOIN join_index ON keywordField', []);
      });

      test('raises error, when index is not suitable for JOIN command', () => {
        joinExpectErrors('FROM index | LEFT JOIN index ON keywordField', [
          '"index" is not a valid JOIN index. Please use a "lookup" mode index.',
        ]);
        joinExpectErrors('FROM index | LEFT JOIN non_existing_index_123 ON keywordField', [
          '"non_existing_index_123" is not a valid JOIN index. Please use a "lookup" mode index.',
        ]);
      });

      test('allows lookup index', () => {
        joinExpectErrors('FROM index | LEFT JOIN join_index ON keywordField', []);
        joinExpectErrors('FROM index | LEFT JOIN join_index_with_alias ON keywordField', []);
      });

      test('allows lookup index alias', () => {
        joinExpectErrors('FROM index | LEFT JOIN join_index_alias_1 ON keywordField', []);
        joinExpectErrors('FROM index | LEFT JOIN join_index_alias_2 ON keywordField', []);
      });

      test('skips lookup index existence validation for coordinator targets', () => {
        joinExpectErrors('FROM index | LOOKUP JOIN _coordinator:join_index ON keywordField', []);
      });

      test('handles correctly conflicts', () => {
        joinExpectErrors(
          'FROM index  | EVAL keywordField = to_IP(keywordField) | LEFT JOIN join_index ON keywordField',
          []
        );
      });
    });

    test.todo('... AS <alias> ...');
  });
});

describe.each(['INNER JOIN', 'LEFT OUTER JOIN'])('%s validation', (mnemonic) => {
  it.each(['k == r', 'k < r', 'k == r AND k > 0', 'k, k + 1', 'true'])(
    'rejects ON %s',
    async (condition) => {
      const { expectErrors: expectQueryErrors } = await setup();
      await expectQueryErrors(`ROW k = 1 | ${mnemonic} (ROW k = 1, r = 2) ON ${condition}`, [
        'ON requires a field or a comma-separated list of fields shared by both sides of the join.',
      ]);
    }
  );

  it('uses the joined columns in later commands and respects KEEP', async () => {
    const { expectErrors: expectQueryErrors } = await setup();
    const query = `ROW id = 1 | ${mnemonic} (ROW id = 1, price = 3 | EVAL tax = price * 2 | KEEP id, tax) ON id`;
    await expectQueryErrors(query + ' | WHERE tax > 0 | STATS total = SUM(tax) BY id', []);
    await expectQueryErrors(query + ' | WHERE price > 0', ['Unknown column "price"']);
  });

  it('validates a second join on a field from the first target', async () => {
    const { expectErrors: expectQueryErrors } = await setup();
    await expectQueryErrors(
      `ROW id = 1 | ${mnemonic} (ROW id = 1, dept = "A") ON id | LEFT OUTER JOIN (ROW dept = "A", cost = 1) ON dept | KEEP id, dept, cost`,
      []
    );
  });

  it('validates the target independently of the FORK branch', async () => {
    const { expectErrors: expectQueryErrors } = await setup();
    await expectQueryErrors(
      `ROW k = 1 | FORK (EVAL local = 1 | ${mnemonic} (ROW k = 1 | WHERE local > 0) ON k) (WHERE k > 0)`,
      ['Unknown column "local"']
    );
  });

  it('validates FORK branches inside the join target', async () => {
    const { expectErrors: expectQueryErrors } = await setup();
    await expectQueryErrors(
      `ROW k = 1 | ${mnemonic} (ROW k = 1 | FORK (WHERE absent > 0) (WHERE k > 0)) ON k`,
      ['Unknown column "absent"']
    );
  });

  it('checks a visible LET binding without fetching lookup indices', async () => {
    const getJoinIndices = jest.fn(async () => ({ indices: [] }));
    const getColumnsFor = jest.fn(async () => []);
    const { errors } = await validateQuery(
      'LET deps = (ROW k = 1); ROW k = 2 | ' + mnemonic + ' deps ON k',
      { getJoinIndices, getColumnsFor }
    );
    expect(errors).toEqual([]);
    expect(getJoinIndices).not.toHaveBeenCalled();
    expect(getColumnsFor).not.toHaveBeenCalled();
  });

  it('leaves self references to LET validation without querying an index', async () => {
    const getColumnsFor = jest.fn(async () => []);
    const { errors } = await validateQuery(
      `LET deps = (ROW k = 1 | ${mnemonic} deps ON k); ROW k = 2`,
      { getColumnsFor }
    );
    expect(errors).toEqual([
      expect.objectContaining({ text: expect.stringContaining('Forward reference') }),
    ]);
    expect(getColumnsFor).not.toHaveBeenCalled();
  });

  it.each(['current', 'later', '(FROM later)'])(
    'does not query an unavailable binding %s when validating subsequent commands',
    async (target) => {
      const getColumnsFor = jest.fn(async () => []);
      const { errors } = await validateQuery(
        `LET current = (ROW k = 1 | ${mnemonic} ${target} ON k | KEEP k); LET later = (ROW k = 2); FROM current | KEEP k`,
        { getColumnsFor },
        { invalidateColumnsCache: true }
      );
      expect(errors).toEqual([
        expect.objectContaining({ text: expect.stringContaining('Forward reference') }),
      ]);
      expect(getColumnsFor).not.toHaveBeenCalled();
    }
  );

  it('checks keys when only column metadata is available', async () => {
    const { errors } = await validateQuery(
      'ROW k = 1 | ' + mnemonic + ' users ON k',
      {
        getColumnsFor: async () => [{ name: 'other', type: 'integer', userDefined: false }],
      },
      { invalidateColumnsCache: true }
    );
    expect(errors).toEqual([
      expect.objectContaining({
        code: 'joinKeyMissing',
        text: 'Unknown column [k] in right side of join',
      }),
    ]);
  });

  it('avoids missing-field errors without column metadata', async () => {
    const { errors } = await validateQuery('ROW k = 1 | ' + mnemonic + ' users ON k');
    expect(errors).toEqual([]);
  });

  it.each(['index', 'view_1', 'dataset_1'])('accepts regular source %s', async (source) => {
    const { expectErrors: expectQueryErrors } = await setup();
    await expectQueryErrors(`ROW keywordField = "a" | ${mnemonic} ${source} ON keywordField`, []);
  });

  it.each([
    ['(ROW k = 1) ON (k)', []],
    ['(ROW k = 1 | EVAL k = missing) ON k', ['Unknown column "missing"']],
    ['(ROW k = 1) ON k, k', ['JOIN key "k" appears more than once in ON.']],
    ['missing_source ON k', ['Unknown data source "missing_source"']],
    ['(ROW k = 2.0, s = "b") ON k, s', []],
    [
      '(ROW k = "bad") ON k',
      ['JOIN key "k" has incompatible types (integer on the left and keyword on the right).'],
    ],
    ['(ROW k = 1 | RENAME k AS renamed) ON k', ['Unknown column [k] in right side of join']],
    ['(ROW right_only = 1) ON right_only', ['Unknown column [right_only] in left side of join']],
    [
      '(ROW x = 1) ON missing',
      [
        'Unknown column [missing] in left side of join',
        'Unknown column [missing] in right side of join',
      ],
    ],
    [
      '(ROW x = 1) ON k, x',
      ['Unknown column [k] in right side of join', 'Unknown column [x] in left side of join'],
    ],
    [
      '(ROW i = 1 | EVAL a = "x", k = a) ON k',
      ['JOIN key "k" has incompatible types (integer on the left and keyword on the right).'],
    ],
    ['(ROW k = 1 | EVAL a = k, b = a + 1) ON k', []],
    ['(ROW k = 1 | EVAL b = a + 1, a = k) ON k', ['Unknown column "a"']],
    ['(ROW k = 2 | WHERE s == "b") ON k', ['Unknown column "s"']],
  ] as const)('validates %s', async (target, messages) => {
    const { expectErrors: expectQueryErrors } = await setup();
    await expectQueryErrors(`ROW k = 1, s = "a" | ${mnemonic} ${target}`, [...messages]);
  });
});
