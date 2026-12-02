/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CUSTOM_CONTENT_MAX_ESQL_QUERIES,
  CUSTOM_CONTENT_MAX_ESQL_QUERIES_TOTAL_LENGTH,
} from '@kbn/custom-content-common';
import { resolveDataQueries } from './resolve_data_queries';

const generate = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  generate.mockImplementation(async ({ description }: { description: string }) => {
    return `FROM generated | /* ${description} */ LIMIT 1`;
  });
});

describe('resolveDataQueries', () => {
  it('refuses queries that are too long together before paying to generate any', async () => {
    const long = 'x'.repeat(CUSTOM_CONTENT_MAX_ESQL_QUERIES_TOTAL_LENGTH);

    await expect(
      resolveDataQueries({
        dataQueries: [{ esql: long }, { esql: 'FROM b' }, { description: 'totals' }],
        existingQueries: [],
        generate,
      })
    ).rejects.toThrow('at most');
    expect(generate).not.toHaveBeenCalled();
  });

  describe('without data queries', () => {
    it('keeps every stored query and reports no change', async () => {
      const result = await resolveDataQueries({
        existingQueries: ['FROM a', 'FROM b'],
        generate,
      });

      expect(result).toEqual({
        queries: ['FROM a', 'FROM b'],
        changed: [false, false],
        hasChanges: false,
        removed: [],
        moved: [],
      });
      expect(generate).not.toHaveBeenCalled();
    });

    it('removes every query when asked to, which counts as a change only if there were any', async () => {
      expect(
        await resolveDataQueries({
          removeAllQueries: true,
          existingQueries: ['FROM a', 'FROM b'],
          generate,
        })
      ).toEqual({ queries: [], changed: [], hasChanges: true, removed: [0, 1], moved: [] });
      expect(
        await resolveDataQueries({ removeAllQueries: true, existingQueries: [], generate })
      ).toEqual({ queries: [], changed: [], hasChanges: false, removed: [], moved: [] });
      expect(generate).not.toHaveBeenCalled();
    });
  });

  describe('a new panel', () => {
    it('generates a query from each description, by position', async () => {
      const { queries, changed } = await resolveDataQueries({
        dataQueries: [{ description: 'totals', index: 'logs' }, { description: 'top hosts' }],
        existingQueries: [],
        generate,
      });

      expect(queries).toEqual([
        'FROM generated | /* totals */ LIMIT 1',
        'FROM generated | /* top hosts */ LIMIT 1',
      ]);
      expect(changed).toEqual([true, true]);
      expect(generate).toHaveBeenNthCalledWith(1, {
        description: 'totals',
        index: 'logs',
        storedQuery: undefined,
        queryCount: 2,
      });
      expect(generate).toHaveBeenNthCalledWith(2, {
        description: 'top hosts',
        index: undefined,
        storedQuery: undefined,
        queryCount: 2,
      });
    });

    it('uses a supplied query as it is and does not generate it', async () => {
      const { queries } = await resolveDataQueries({
        dataQueries: [{ esql: 'FROM mine' }, { description: 'top hosts' }],
        existingQueries: [],
        generate,
      });

      expect(queries[0]).toBe('FROM mine');
      expect(generate).toHaveBeenCalledTimes(1);
    });

    it('lets a supplied query win over a description', async () => {
      const { queries } = await resolveDataQueries({
        dataQueries: [{ esql: 'FROM mine', description: 'ignored' }],
        existingQueries: [],
        generate,
      });

      expect(queries).toEqual(['FROM mine']);
      expect(generate).not.toHaveBeenCalled();
    });

    it('generates the queries in parallel', async () => {
      const started: string[] = [];
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      generate.mockImplementation(async ({ description }: { description: string }) => {
        started.push(description);
        await gate;
        return `FROM ${description}`;
      });

      const pending = resolveDataQueries({
        dataQueries: [{ description: 'a' }, { description: 'b' }, { description: 'c' }],
        existingQueries: [],
        generate,
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(started).toEqual(['a', 'b', 'c']);
      release();
      await expect(pending).resolves.toMatchObject({ queries: ['FROM a', 'FROM b', 'FROM c'] });
    });

    it.each([[{}], [{ index: 'logs' }], [{ description: '  ' }]])(
      'rejects a data query with nothing to build a query from: %j',
      async (dataQuery) => {
        await expect(
          resolveDataQueries({
            dataQueries: [{ description: 'ok' }, dataQuery],
            existingQueries: [],
            generate,
          })
        ).rejects.toThrow(
          /Data query 2 adds a new query, so it needs a `description` or an `esql`/
        );
      }
    );
  });

  describe('an existing panel', () => {
    const existingQueries = ['FROM main', 'FROM second', 'FROM third'];

    describe('removing queries', () => {
      it('removes the query at a position, and the later ones move up unchanged', async () => {
        const result = await resolveDataQueries({
          dataQueries: [{}, { remove: true }],
          existingQueries,
          generate,
        });

        expect(result).toEqual({
          queries: ['FROM main', 'FROM third'],
          changed: [false, false],
          hasChanges: true,
          removed: [1],
          moved: [{ from: 2, to: 1 }],
        });
        expect(generate).not.toHaveBeenCalled();
      });

      it('removes the main query, so the next one becomes the main one', async () => {
        const { queries, removed, moved } = await resolveDataQueries({
          dataQueries: [{ remove: true }],
          existingQueries,
          generate,
        });

        expect(queries).toEqual(['FROM second', 'FROM third']);
        expect(removed).toEqual([0]);
        expect(moved).toEqual([
          { from: 1, to: 0 },
          { from: 2, to: 1 },
        ]);
      });

      it('compares a changed query with the stored one it replaces, not the one now at its position', async () => {
        const { queries, changed } = await resolveDataQueries({
          dataQueries: [{ remove: true }, {}, { esql: 'FROM third | LIMIT 5' }],
          existingQueries,
          generate,
        });

        expect(queries).toEqual(['FROM second', 'FROM third | LIMIT 5']);
        expect(changed).toEqual([false, true]);
      });

      it('generates with the number of queries the panel ends up with', async () => {
        await resolveDataQueries({
          dataQueries: [{}, { remove: true }, { description: 'top hosts' }],
          existingQueries,
          generate,
        });

        expect(generate).toHaveBeenCalledWith(
          expect.objectContaining({ storedQuery: 'FROM third', queryCount: 2 })
        );
      });

      it('leaves a static panel when every query is removed one by one', async () => {
        const result = await resolveDataQueries({
          dataQueries: [{ remove: true }, { remove: true }, { remove: true }],
          existingQueries,
          generate,
        });

        expect(result).toEqual({
          queries: [],
          changed: [],
          hasChanges: true,
          removed: [0, 1, 2],
          moved: [],
        });
      });

      it('rejects removing a position the panel does not have', async () => {
        await expect(
          resolveDataQueries({
            dataQueries: [{}, {}, {}, { remove: true }],
            existingQueries,
            generate,
          })
        ).rejects.toThrow('Data query 4 removes a query, but the panel has only 3');
      });
    });

    it('keeps the queries of empty data queries and of positions the list does not reach', async () => {
      const { queries, changed } = await resolveDataQueries({
        dataQueries: [{}],
        existingQueries,
        generate,
      });

      expect(queries).toEqual(existingQueries);
      expect(changed).toEqual([false, false, false]);
      expect(generate).not.toHaveBeenCalled();
    });

    it('regenerates only the position that has a description, seeded with its stored query', async () => {
      const { queries, changed } = await resolveDataQueries({
        dataQueries: [{}, { description: 'top 10 hosts' }],
        existingQueries,
        generate,
      });

      expect(queries).toEqual([
        'FROM main',
        'FROM generated | /* top 10 hosts */ LIMIT 1',
        'FROM third',
      ]);
      expect(changed).toEqual([false, true, false]);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith({
        description: 'top 10 hosts',
        index: undefined,
        storedQuery: 'FROM second',
        queryCount: 3,
      });
    });

    it('replaces the query at a position with a supplied one', async () => {
      const { queries, changed } = await resolveDataQueries({
        dataQueries: [{}, {}, { esql: 'FROM replaced' }],
        existingQueries,
        generate,
      });

      expect(queries).toEqual(['FROM main', 'FROM second', 'FROM replaced']);
      expect(changed).toEqual([false, false, true]);
    });

    it('reports an unchanged position as unchanged when its replacement is identical', async () => {
      const { changed } = await resolveDataQueries({
        dataQueries: [{ esql: 'FROM main' }],
        existingQueries,
        generate,
      });
      expect(changed[0]).toBe(false);
    });

    it('adds a query after the stored ones', async () => {
      const { queries, changed } = await resolveDataQueries({
        dataQueries: [{}, {}, {}, { description: 'a fourth' }],
        existingQueries,
        generate,
      });

      expect(queries).toHaveLength(4);
      expect(queries[3]).toContain('a fourth');
      expect(changed).toEqual([false, false, false, true]);
      expect(generate).toHaveBeenCalledWith({
        description: 'a fourth',
        index: undefined,
        storedQuery: undefined,
        queryCount: 4,
      });
    });

    it('rejects a new position with nothing to build a query from', async () => {
      await expect(
        resolveDataQueries({
          dataQueries: [{}, {}, {}, {}],
          existingQueries,
          generate,
        })
      ).rejects.toThrow(/Data query 4 adds a new query/);
    });
  });

  it('rejects a list that would leave the panel with more queries than it can hold', async () => {
    const dataQueries = Array.from({ length: CUSTOM_CONTENT_MAX_ESQL_QUERIES + 1 }, () => ({
      esql: 'FROM x',
    }));
    await expect(
      resolveDataQueries({ dataQueries, existingQueries: [], generate })
    ).rejects.toThrow(new RegExp(`holds at most ${CUSTOM_CONTENT_MAX_ESQL_QUERIES} queries`));
  });

  it('fails when a query cannot be generated, naming nothing that was half-applied', async () => {
    generate.mockRejectedValueOnce(new Error('no query produced'));
    await expect(
      resolveDataQueries({
        dataQueries: [{ description: 'a' }, { description: 'b' }],
        existingQueries: [],
        generate,
      })
    ).rejects.toThrow('no query produced');
  });
});
