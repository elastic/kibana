/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ModelProvider, ToolEventEmitter } from '@kbn/agent-builder-server';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import { createCustomContentTemplateResolver } from '@kbn/custom-content-server';
import { ESQLVariableType } from '@kbn/esql-types';
import type { Logger } from '@kbn/logging';
import { generateCustomContentEsql } from '../shared/custom_content_esql';
import { buildCustomContentConfig } from './build_custom_content_config';

jest.mock('../shared/custom_content_esql', () => ({ generateCustomContentEsql: jest.fn() }));
jest.mock('@kbn/custom-content-server', () => ({ createCustomContentTemplateResolver: jest.fn() }));

const mockGenerate = generateCustomContentEsql as jest.Mock;
const mockCreateResolver = createCustomContentTemplateResolver as jest.Mock;
const mockResolveTemplate = jest.fn();

const STORED = 'FROM logs | STATS count = COUNT(*) BY host';
const GENERATED = 'FROM logs | STATS count = COUNT(*) BY machine.os';
const EXPLICIT = 'FROM logs | LIMIT 5';
const OLD_TEMPLATE = '<div>old</div>';

const deps = {
  modelProvider: {} as ModelProvider,
  logger: {} as Logger,
  events: {} as ToolEventEmitter,
  esClient: {} as IScopedClusterClient,
};

const build = (params: Partial<Parameters<typeof buildCustomContentConfig>[0]>) =>
  buildCustomContentConfig({ nlQuery: 'Show KPI', ...deps, ...params });

describe('buildCustomContentConfig', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGenerate.mockResolvedValue(GENERATED);
    mockResolveTemplate.mockResolvedValue({ template: '<div>resolved</div>', height: 320 });
    mockCreateResolver.mockReturnValue(mockResolveTemplate);
  });

  describe('a new panel', () => {
    it('generates the query of a described data query and writes the template from it', async () => {
      const result = await build({ dataQueries: [{ description: 'Show KPI', index: 'logs-*' }] });

      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({
          nlQuery: 'Show KPI',
          index: 'logs-*',
          existingQueries: [],
          queryCount: 1,
        })
      );
      expect(mockResolveTemplate).toHaveBeenCalledWith({
        prompt: 'Show KPI',
        esqlQueries: [GENERATED],
        changedQueries: [true],
        removedQueries: [],
        movedQueries: [],
        existingTemplate: undefined,
      });
      expect(result).toEqual({
        esqlQueries: [GENERATED],
        template: '<div>resolved</div>',
        height: 320,
      });
    });

    it('uses a supplied query without generating', async () => {
      const result = await build({ dataQueries: [{ esql: EXPLICIT }] });

      expect(mockGenerate).not.toHaveBeenCalled();
      expect(result.esqlQueries[0]).toBe(EXPLICIT);
    });

    it('creates a data-free panel when asked to remove every query', async () => {
      const result = await build({ removeAllQueries: true });

      expect(mockGenerate).not.toHaveBeenCalled();
      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: 'Show KPI', esqlQueries: [] })
      );
      expect(result.esqlQueries[0]).toBeUndefined();
    });

    it('passes the time range to the generation and to the template, which samples over it', async () => {
      const timeRange = { from: 'now-7d', to: 'now' };
      await build({ dataQueries: [{ description: 'Show KPI' }], timeRange });

      expect(mockGenerate).toHaveBeenCalledWith(expect.objectContaining({ timeRange }));
      expect(mockResolveTemplate).toHaveBeenCalledWith(expect.objectContaining({ timeRange }));
    });

    it('propagates a generation failure instead of writing a data-free panel', async () => {
      mockGenerate.mockRejectedValue(new Error('Could not generate an ES|QL query'));

      await expect(build({ dataQueries: [{ description: 'Show KPI' }] })).rejects.toThrow(
        'Could not generate an ES|QL query'
      );
      expect(mockResolveTemplate).not.toHaveBeenCalled();
    });
  });

  describe('an edit of a panel with data', () => {
    const existing = { esqlQueries: [STORED], template: OLD_TEMPLATE };

    it('keeps the stored query by default and refines the template without sampling', async () => {
      const result = await build({ nlQuery: 'Make it blue', existing });

      expect(mockGenerate).not.toHaveBeenCalled();
      expect(mockResolveTemplate).toHaveBeenCalledWith({
        prompt: 'Make it blue',
        esqlQueries: [STORED],
        changedQueries: [false],
        removedQueries: [],
        movedQueries: [],
        existingTemplate: OLD_TEMPLATE,
      });
      expect(result.esqlQueries[0]).toBe(STORED);
    });

    it('replaces the stored query with a supplied one and samples it', async () => {
      const result = await build({ existing, dataQueries: [{ esql: EXPLICIT }] });

      expect(result.esqlQueries[0]).toBe(EXPLICIT);
      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ esqlQueries: [EXPLICIT], changedQueries: [true] })
      );
    });

    it('does not report a change when the supplied query equals the stored one', async () => {
      await build({ existing, dataQueries: [{ esql: STORED }] });

      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ esqlQueries: [STORED], changedQueries: [false] })
      );
    });

    it('removes the query when asked to remove every query', async () => {
      expect((await build({ existing, removeAllQueries: true })).esqlQueries).toEqual([]);
    });

    it('regenerates from the stored query when its data query has a description', async () => {
      const result = await build({ existing, dataQueries: [{ description: 'Show KPI' }] });

      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({ existingQueries: [STORED] })
      );
      expect(result.esqlQueries[0]).toBe(GENERATED);
    });
  });

  describe('an edit of a panel without data', () => {
    const existing = { template: OLD_TEMPLATE };

    it('stays data-free by default', async () => {
      const result = await build({ existing });

      expect(mockGenerate).not.toHaveBeenCalled();
      expect(result.esqlQueries[0]).toBeUndefined();
    });

    it('generates a query when a data query has a description', async () => {
      expect(
        (await build({ existing, dataQueries: [{ description: 'Show KPI' }] })).esqlQueries[0]
      ).toBe(GENERATED);
      expect(mockGenerate).toHaveBeenCalledWith(expect.objectContaining({ existingQueries: [] }));
    });
  });

  describe('the template', () => {
    it('is kept, without a model call, when an edit has no prompt and keeps the query', async () => {
      const result = await build({
        nlQuery: undefined,
        existing: { esqlQueries: [STORED], template: OLD_TEMPLATE },
      });

      expect(mockResolveTemplate).not.toHaveBeenCalled();
      expect(result).toEqual({ esqlQueries: [STORED], template: OLD_TEMPLATE });
    });

    it('is written again, with an empty prompt, when an edit only changes the query', async () => {
      const result = await build({
        nlQuery: undefined,
        dataQueries: [{ esql: EXPLICIT }],
        existing: { esqlQueries: [STORED], template: OLD_TEMPLATE },
      });

      expect(mockResolveTemplate).toHaveBeenCalledWith({
        prompt: '',
        esqlQueries: [EXPLICIT],
        changedQueries: [true],
        removedQueries: [],
        movedQueries: [],
        existingTemplate: OLD_TEMPLATE,
      });
      expect(result.template).toBe('<div>resolved</div>');
    });

    it('is written again when an edit removes the query', async () => {
      await build({
        nlQuery: undefined,
        removeAllQueries: true,
        existing: { esqlQueries: [STORED], template: OLD_TEMPLATE },
      });

      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: '', esqlQueries: [], changedQueries: [] })
      );
    });

    it('tells the template step which queries were removed and where the others moved', async () => {
      await build({
        nlQuery: undefined,
        dataQueries: [{ remove: true }],
        existing: { esqlQueries: [STORED, EXPLICIT], template: OLD_TEMPLATE },
      });

      expect(mockGenerate).not.toHaveBeenCalled();
      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: '',
          esqlQueries: [EXPLICIT],
          changedQueries: [false],
          removedQueries: [0],
          movedQueries: [{ from: 1, to: 0 }],
          existingTemplate: OLD_TEMPLATE,
        })
      );
    });

    it('fails the build when the template cannot be written', async () => {
      mockResolveTemplate.mockRejectedValue(new Error('Generated template was rejected'));

      await expect(build({ removeAllQueries: true })).rejects.toThrow(
        'Generated template was rejected'
      );
    });
  });
  describe('additional queries', () => {
    const existing = {
      esqlQueries: [STORED, 'FROM metrics', 'FROM traces'],
      template: OLD_TEMPLATE,
    };

    it('keeps them through an edit, and gives them to the template resolver with the main query', async () => {
      const result = await build({ nlQuery: 'Make it blue', existing });

      expect(result.esqlQueries).toEqual([STORED, 'FROM metrics', 'FROM traces']);
      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          esqlQueries: [STORED, 'FROM metrics', 'FROM traces'],
          changedQueries: [false, false, false],
        })
      );
    });

    it('keeps them, and the template, when an edit has no prompt and keeps the query', async () => {
      const result = await build({ nlQuery: undefined, existing });

      expect(mockResolveTemplate).not.toHaveBeenCalled();
      expect(result).toEqual({
        esqlQueries: [STORED, 'FROM metrics', 'FROM traces'],
        template: OLD_TEMPLATE,
      });
    });

    it('keeps them after the main query when it is replaced or regenerated', async () => {
      const replaced = await build({ dataQueries: [{ esql: EXPLICIT }], existing });
      const regenerated = await build({ dataQueries: [{ description: 'Show KPI' }], existing });

      expect(replaced.esqlQueries).toEqual([EXPLICIT, 'FROM metrics', 'FROM traces']);
      expect(regenerated.esqlQueries).toEqual([GENERATED, 'FROM metrics', 'FROM traces']);
    });

    it('drops them, and does not pass them on, when every query is removed', async () => {
      const result = await build({ removeAllQueries: true, existing });

      expect(result.esqlQueries).toEqual([]);
      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ esqlQueries: [] })
      );
    });
  });

  describe('data queries', () => {
    const stored = [STORED, 'FROM metrics', 'FROM traces'];
    const existing = { esqlQueries: stored, template: OLD_TEMPLATE };

    it('generates each query of a new panel from its own description, by position', async () => {
      mockGenerate.mockImplementation(
        async ({ nlQuery }: { nlQuery: string }) => `FROM ${nlQuery}`
      );

      const result = await build({
        nlQuery: 'A KPI row and a ranked list',
        dataQueries: [{ description: 'totals', index: 'logs' }, { description: 'top hosts' }],
      });

      expect(result.esqlQueries).toEqual(['FROM totals', 'FROM top hosts']);
      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({
          nlQuery: 'totals',
          index: 'logs',
          existingQueries: [],
          queryCount: 2,
        })
      );
      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'A KPI row and a ranked list',
          esqlQueries: ['FROM totals', 'FROM top hosts'],
          changedQueries: [true, true],
        })
      );
    });

    it('uses a supplied query as it is, without generating it', async () => {
      const result = await build({ dataQueries: [{ esql: EXPLICIT }, { esql: 'FROM b' }] });

      expect(mockGenerate).not.toHaveBeenCalled();
      expect(result.esqlQueries).toEqual([EXPLICIT, 'FROM b']);
    });

    it('changes only the position it names, and tells the template which one changed', async () => {
      const result = await build({
        nlQuery: 'Add the p95 to the second table',
        existing,
        dataQueries: [{}, { esql: 'FROM metrics | STATS p95 = PERCENTILE(x, 95)' }],
      });

      expect(result.esqlQueries).toEqual([
        STORED,
        'FROM metrics | STATS p95 = PERCENTILE(x, 95)',
        'FROM traces',
      ]);
      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ changedQueries: [false, true, false] })
      );
    });

    it('regenerates a position from the stored query at that position', async () => {
      mockGenerate.mockResolvedValue('FROM metrics | LIMIT 10');

      await build({
        nlQuery: 'Show ten',
        existing,
        dataQueries: [{}, { description: 'the ten busiest services' }],
      });

      expect(mockGenerate).toHaveBeenCalledTimes(1);
      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({
          nlQuery: 'the ten busiest services',
          existingQueries: ['FROM metrics'],
        })
      );
    });

    it('adds a query after the stored ones', async () => {
      const result = await build({
        nlQuery: 'Add a table of errors',
        existing,
        dataQueries: [{}, {}, {}, { esql: 'FROM errors' }],
      });

      expect(result.esqlQueries).toEqual([...stored, 'FROM errors']);
    });

    it('keeps the template, without a model call, when nothing changes and there is no prompt', async () => {
      const result = await build({ nlQuery: undefined, existing, dataQueries: [{}] });

      expect(mockResolveTemplate).not.toHaveBeenCalled();
      expect(result).toEqual({ esqlQueries: stored, template: OLD_TEMPLATE });
    });

    it('rewrites the template when a query changes, even with no prompt', async () => {
      await build({ nlQuery: undefined, existing, dataQueries: [{}, { esql: 'FROM other' }] });

      expect(mockResolveTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: '', changedQueries: [false, true, false] })
      );
    });

    it('asks for the control values of the queries it samples, and of no other', async () => {
      const resolveEsqlVariables = jest.fn().mockResolvedValue([]);

      await build({
        existing,
        resolveEsqlVariables,
        dataQueries: [{}, { esql: 'FROM changed | WHERE h == ?host' }],
      });

      expect(resolveEsqlVariables).toHaveBeenCalledTimes(1);
      expect(resolveEsqlVariables).toHaveBeenCalledWith(
        ['FROM changed | WHERE h == ?host'],
        undefined
      );
    });

    it('fails the build when a data query cannot be turned into a query', async () => {
      await expect(build({ existing, dataQueries: [{}, {}, {}, {}] })).rejects.toThrow(
        /Data query 4 adds a new query/
      );
    });
  });

  describe('control values', () => {
    const esqlVariables = [{ key: 'host', value: 'web-1', type: ESQLVariableType.VALUES }];
    const hostQuery = 'FROM logs | WHERE host.name == ?host | STATS n = COUNT(*)';
    const resolveEsqlVariables = jest.fn();

    beforeEach(() => {
      resolveEsqlVariables.mockReset();
      resolveEsqlVariables.mockResolvedValue(esqlVariables);
    });

    it('asks for those the supplied query of a new panel uses, to sample it', async () => {
      await build({ dataQueries: [{ esql: hostQuery }], resolveEsqlVariables });

      expect(resolveEsqlVariables).toHaveBeenLastCalledWith([hostQuery], undefined);
      expect(mockResolveTemplate).toHaveBeenCalledWith(expect.objectContaining({ esqlVariables }));
    });

    it('asks for any variable before generating, and for those the generated query uses', async () => {
      mockGenerate.mockResolvedValue(hostQuery);

      await build({ dataQueries: [{ description: 'Show KPI' }], resolveEsqlVariables });

      expect(resolveEsqlVariables).toHaveBeenNthCalledWith(1, [], { anyVariable: true });
      expect(mockGenerate).toHaveBeenCalledWith(expect.objectContaining({ esqlVariables }));
      expect(resolveEsqlVariables).toHaveBeenLastCalledWith([hostQuery], undefined);
      expect(mockResolveTemplate).toHaveBeenCalledWith(expect.objectContaining({ esqlVariables }));
    });

    it('includes the stored query when regenerating', async () => {
      const stored = 'FROM logs | WHERE host.name == ?host | STATS hits = COUNT(*)';

      await build({
        dataQueries: [{ description: 'Show KPI' }],
        resolveEsqlVariables,
        existing: { esqlQueries: [stored], template: OLD_TEMPLATE },
      });

      expect(resolveEsqlVariables).toHaveBeenNthCalledWith(1, [stored], { anyVariable: true });
      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({ existingQueries: [stored], esqlVariables })
      );
    });

    it('asks for nothing when no query runs: a data-free panel, or an edit that keeps its query', async () => {
      await build({ removeAllQueries: true, resolveEsqlVariables });
      await build({
        resolveEsqlVariables,
        existing: { esqlQueries: [hostQuery], template: OLD_TEMPLATE },
      });

      expect(resolveEsqlVariables).not.toHaveBeenCalled();
      for (const [call] of mockResolveTemplate.mock.calls) {
        expect(call.esqlVariables).toBeUndefined();
      }
    });

    it('sends none when there is no resolver', async () => {
      await build({ dataQueries: [{ description: 'Show KPI' }] });

      expect(mockGenerate.mock.calls[0][0].esqlVariables).toBeUndefined();
      expect(mockResolveTemplate.mock.calls[0][0].esqlVariables).toBeUndefined();
    });
  });
});
