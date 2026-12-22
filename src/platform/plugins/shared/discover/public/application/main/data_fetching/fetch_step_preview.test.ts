/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { getQuerySteps } from '@kbn/esql-utils';
import { createDiscoverServicesMock } from '../../../__mocks__/services';
import { EMPTY_CONTEXT_AWARENESS_TOOLKIT } from '../../../context_awareness';
import { createEsqlSource } from './create_esql_source';
import {
  closeStepPreview,
  findLastStepWithRows,
  runStepPreview,
  type StepPreviewContext,
  type StepPreviewState,
} from './fetch_step_preview';

jest.mock('./create_esql_source', () => ({ createEsqlSource: jest.fn() }));

const query = 'FROM logs | WHERE a > 1 | EVAL b = a | STATS c = COUNT(*) | WHERE c > 5 | SORT c';
const steps = getQuerySteps(query);
const context: StepPreviewContext = {
  timeRange: { from: 'now-1h', to: 'now' },
  timeRangeAbsolute: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T01:00:00.000Z' },
  esqlVariables: [],
  esqlApproximation: false,
};

const buildResponse = (rows: Array<Record<string, number>>) => ({
  rawResponse: { columns: [], values: [] },
  datatable: {
    type: 'datatable',
    columns: Object.keys(rows[0] ?? {}).map((name) => ({
      id: name,
      name,
      meta: { type: 'number' },
    })),
    rows,
  },
});

const setup = () => {
  const services = createDiscoverServicesMock();
  const search = services.data.search.esql as jest.Mock;
  search.mockReset();
  const scopedProfilesManager = services.profilesManager.createScopedProfilesManager({
    scopedEbtManager: services.ebtManager.createScopedEBTManager(),
    toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
  });
  const stepPreview$ = new BehaviorSubject<StepPreviewState | undefined>(undefined);
  const run = (activeIndex: number) =>
    runStepPreview({
      request: { query, steps, activeIndex },
      context,
      stepPreview$,
      services,
      scopedProfilesManager,
    });
  return { services, search, scopedProfilesManager, stepPreview$, run };
};

describe('step preview fetching', () => {
  beforeEach(() => {
    jest.mocked(createEsqlSource).mockReset();
    jest.mocked(createEsqlSource).mockResolvedValue(createMockEsqlSource([], [], '@timestamp'));
  });

  describe('runStepPreview', () => {
    it('runs the query up to the step with what the results of the tab run with', async () => {
      const { search, stepPreview$, run } = setup();
      search.mockResolvedValue(buildResponse([{ a: 2 }]));

      const running = run(1);
      expect(stepPreview$.getValue()).toMatchObject({ isLoading: true, result: undefined });
      await running;

      expect(search).toHaveBeenCalledTimes(1);
      expect(search.mock.calls[0][0]).toMatchObject({
        query: expect.stringMatching(/^FROM logs \| WHERE a > 1\s*\| LIMIT 11$/),
        kibanaQueryContext: {
          timeRange: context.timeRangeAbsolute,
          timeField: '@timestamp',
          esqlVariables: [],
        },
        approximation: false,
      });
      expect(stepPreview$.getValue()).toMatchObject({
        isLoading: false,
        result: { records: [{ flattened: { a: 2 } }] },
      });
    });

    it('keeps the rows of the step before until the new ones arrive', async () => {
      const { search, stepPreview$, run } = setup();
      search.mockResolvedValue(buildResponse([{ a: 2 }]));
      await run(1);
      const { result } = stepPreview$.getValue() ?? {};

      const running = run(2);

      expect(stepPreview$.getValue()).toMatchObject({
        isLoading: true,
        request: { activeIndex: 2 },
      });
      expect(stepPreview$.getValue()?.result).toBe(result);
      await running;
      expect(stepPreview$.getValue()?.result).not.toBe(result);
    });

    it('cancels the step before, and ignores what it still returns', async () => {
      const { search, stepPreview$, run } = setup();
      let finishFirst: (response: ReturnType<typeof buildResponse>) => void = () => {};
      search
        .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
        .mockResolvedValueOnce(buildResponse([{ a: 2 }]));

      const first = run(1);
      await new Promise((resolve) => setTimeout(resolve));
      await run(0);
      finishFirst(buildResponse([{ a: 1 }]));
      await first;

      expect(search.mock.calls[0][1].abortSignal.aborted).toBe(true);
      expect(stepPreview$.getValue()).toMatchObject({
        request: { activeIndex: 0 },
        result: { records: [{ flattened: { a: 2 } }] },
      });
    });

    it('keeps the error of a step that failed', async () => {
      const { search, stepPreview$, run } = setup();
      search.mockRejectedValue(new Error('Unknown column [a]'));

      await run(1);

      expect(stepPreview$.getValue()).toMatchObject({
        isLoading: false,
        error: new Error('Unknown column [a]'),
      });
      expect(stepPreview$.getValue()?.result).toBeUndefined();
    });
  });

  it('stays closed when the request ends after the preview was closed', async () => {
    const { search, stepPreview$, run } = setup();
    search.mockResolvedValue(buildResponse([{ a: 2 }]));

    const running = run(1);
    closeStepPreview(stepPreview$);
    await running;

    expect(stepPreview$.getValue()).toBeUndefined();
  });

  describe('findLastStepWithRows', () => {
    const find = async (lastStepWithRows: number) => {
      const { search, services, scopedProfilesManager } = setup();
      // The number of pipes before the added limit tells which step it is.
      search.mockImplementation(async ({ query: esql }: { query: string }) =>
        buildResponse(esql.split('|').length - 2 <= lastStepWithRows ? [{ a: 1 }] : [])
      );
      const index = await findLastStepWithRows({
        steps,
        context,
        abortSignal: new AbortController().signal,
        services,
        scopedProfilesManager,
      });
      return { index, search };
    };

    it.each([0, 1, 2, 3, 4])('finds step %i with at most 3 requests', async (lastStepWithRows) => {
      const { index, search } = await find(lastStepWithRows);

      expect(index).toBe(lastStepWithRows);
      expect(search.mock.calls.length).toBeLessThanOrEqual(3);
      search.mock.calls.forEach(([{ query: esql }]) => expect(esql).toMatch(/\| LIMIT 1$/));
    });

    it('returns the first step when the source has no rows', async () => {
      expect((await find(-1)).index).toBe(0);
    });

    it('stops when it is cancelled', async () => {
      const { search, services, scopedProfilesManager } = setup();
      const abortController = new AbortController();
      abortController.abort();

      await expect(
        findLastStepWithRows({
          steps,
          context,
          abortSignal: abortController.signal,
          services,
          scopedProfilesManager,
        })
      ).rejects.toThrow();
      expect(search).not.toHaveBeenCalled();
    });
  });
});
