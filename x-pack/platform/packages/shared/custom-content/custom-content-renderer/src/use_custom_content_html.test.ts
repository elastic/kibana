/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import type { EuiThemeComputed } from '@elastic/eui';

// DOMPurify requires a real DOM — pass-through in Jest
jest.mock('dompurify', () => ({
  __esModule: true,
  default: { sanitize: jest.fn((html: string) => html), addHook: jest.fn(), removeHook: jest.fn() },
}));

jest.mock('./fetch_esql_data');
jest.mock('./fill_template');

import type { EuiThemeColorModeStandard } from '@elastic/eui';
import type { HttpStart } from '@kbn/core-http-browser';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import { ESQLVariableType } from '@kbn/esql-types';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import DOMPurify from 'dompurify';
import { fetchEsqlData } from './fetch_esql_data';
import { fillTemplateDatasets, hasLoadingStates } from './fill_template';
import { useCustomContentHtml } from './use_custom_content_html';
import type { CustomContentRendererServices } from './types';

const mockFetchEsqlData = fetchEsqlData as jest.MockedFunction<typeof fetchEsqlData>;
const mockFillTemplate = fillTemplateDatasets as jest.MockedFunction<typeof fillTemplateDatasets>;
const mockHasLoadingStates = hasLoadingStates as jest.MockedFunction<typeof hasLoadingStates>;

const mockHttp = { basePath: { get: () => '', serverBasePath: '' } } as unknown as HttpStart;
const mockSearch = jest.fn();

const mockEuiTheme = {
  colors: {
    textParagraph: '#343741',
    emptyShade: '#FFFFFF',
    lightestShade: '#F5F7FA',
    primary: '#0077CC',
    accentSecondary: '#008B87',
    accent: '#F04E98',
    warning: '#FEC514',
    danger: '#BD271E',
    borderBasePlain: '#D3DAE6',
  },
  size: { xs: '4px', s: '8px', m: '12px', base: '16px', l: '24px' },
  border: { radius: { medium: '6px', small: '4px' } },
  animation: {
    fast: '150ms',
    normal: '250ms',
    slow: '350ms',
    resistance: 'cubic-bezier(.32,.72,0,1)',
  },
  font: {
    family: 'Inter, sans-serif',
  },
} as unknown as EuiThemeComputed;

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchEsqlData.mockResolvedValue({ columns: [], values: [], all_columns: [] });
  mockFillTemplate.mockResolvedValue('<div>rendered</div>');
  mockHasLoadingStates.mockResolvedValue(false);
});

const mockServices = {
  http: mockHttp,
  search: mockSearch as unknown as CustomContentRendererServices['search'],
};

const baseParams: Parameters<typeof useCustomContentHtml>[0] = {
  services: mockServices,
  embeddableId: 'panel-1',
  esqlQueries: [],
  timeRange: undefined,
  generationVersion: 0,
  savedTemplate: undefined,
  colorMode: 'LIGHT' as const,
  euiTheme: mockEuiTheme,
  isApproximate: false,
  projectRouting: undefined,
  query: undefined,
  filters: undefined,
  esqlVariables: undefined,
  isInteractive: true,
};

const VALID_HTML = `<html><body><p>hello</p></body></html>`;

describe('useCustomContentHtml', () => {
  describe('no template available', () => {
    it('leaves isLoading false and signals noContent when there is no stored template', () => {
      const { result } = renderHook(() => useCustomContentHtml(baseParams));
      expect(result.current.isLoading).toBe(false);
      expect(result.current.html).toBe('');
      expect(result.current.noContent).toBe(true);
    });

    it('treats a whitespace-only template as no content rather than rendering a blank panel', () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...baseParams, savedTemplate: '   \n  ' })
      );
      expect(result.current.noContent).toBe(true);
      expect(result.current.html).toBe('');
    });

    it('does not fetch ES|QL for a whitespace-only template', () => {
      renderHook(() =>
        useCustomContentHtml({
          ...baseParams,
          savedTemplate: '   ',
          esqlQueries: ['FROM logs | LIMIT 10'],
        })
      );
      expect(mockFetchEsqlData).not.toHaveBeenCalled();
    });

    it('clears a stale error and html when savedTemplate transitions to undefined', async () => {
      mockFetchEsqlData.mockRejectedValueOnce(new Error('index not found'));

      const { result, rerender } = renderHook(
        ({ savedTemplate }: { savedTemplate: string | undefined }) =>
          useCustomContentHtml({
            ...baseParams,
            esqlQueries: ['FROM logs | LIMIT 10'],
            savedTemplate,
          }),
        { initialProps: { savedTemplate: 'hello' as string | undefined } }
      );

      await waitFor(() => expect(result.current.error).toBe('index not found'));

      rerender({ savedTemplate: undefined });

      await waitFor(() => expect(result.current.error).toBeUndefined());
      expect(result.current.html).toBe('');
      expect(result.current.noContent).toBe(true);
    });
  });

  describe('fast path — static panel with stored template', () => {
    it('renders the stored HTML immediately with no fetch calls', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...baseParams, savedTemplate: VALID_HTML })
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.html).toContain('hello');
      expect(result.current.noContent).toBe(false);
      expect(mockFetchEsqlData).not.toHaveBeenCalled();
    });
  });

  describe('fast path — ES|QL panel with stored template', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
      savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
    };

    it('calls fetchEsqlData and fillTemplate', async () => {
      const { result } = renderHook(() => useCustomContentHtml(esqlParams));

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledTimes(1);
      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({
          isApproximate: false,
          projectRouting: undefined,
          query: undefined,
          filters: undefined,
        })
      );
      expect(mockFillTemplate).toHaveBeenCalledWith(esqlParams.savedTemplate, [
        { columns: [], rows: [] },
      ]);
      expect(result.current.html).toContain('rendered');
      expect(result.current.noContent).toBe(false);
    });

    it('fetches every additional query and fills the template with one dataset per query', async () => {
      const columns = [{ name: 'n', type: 'long' }];
      mockFetchEsqlData
        .mockResolvedValueOnce({ columns, values: [[1]], all_columns: columns })
        .mockResolvedValueOnce({ columns, values: [[2]], all_columns: columns });

      const { result } = renderHook(() =>
        useCustomContentHtml({
          ...esqlParams,
          esqlQueries: [...esqlParams.esqlQueries, 'FROM metrics | STATS n = COUNT()'],
        })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledTimes(2);
      expect(mockFetchEsqlData).toHaveBeenNthCalledWith(
        2,
        mockSearch,
        mockHttp,
        'FROM metrics | STATS n = COUNT()',
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ keepRequests: true })
      );
      expect(mockFillTemplate).toHaveBeenCalledWith(esqlParams.savedTemplate, [
        { columns, rows: [[1]] },
        { columns, rows: [[2]] },
      ]);
    });

    it('reports the columns of every query with their query and type, for the host to act on clicks', async () => {
      const [first] = esqlParams.esqlQueries;
      const second = 'FROM metrics | STATS n = AVG(load)';
      mockFetchEsqlData
        .mockResolvedValueOnce({
          columns: [
            { name: 'host', type: 'keyword' },
            { name: 'n', type: 'long' },
          ],
          values: [],
          all_columns: [],
        })
        .mockResolvedValueOnce({
          columns: [{ name: 'n', type: 'double' }],
          values: [],
          all_columns: [],
        });

      const { result } = renderHook(() =>
        useCustomContentHtml({ ...esqlParams, esqlQueries: [first, second] })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.columns).toEqual(
        new Map([
          ['host', [{ query: first, type: 'keyword' }]],
          [
            'n',
            [
              { query: first, type: 'long' },
              { query: second, type: 'double' },
            ],
          ],
        ])
      );
    });

    it.each<[string, { esqlQueries: string[]; savedTemplate: string | undefined }]>([
      ['becomes static', { esqlQueries: [], savedTemplate: '<p>static</p>' }],
      ['loses its template', { esqlQueries: ['FROM logs | LIMIT 10'], savedTemplate: undefined }],
    ])('forgets the columns when a panel with data %s', async (_, next) => {
      mockFetchEsqlData.mockResolvedValueOnce({
        columns: [{ name: 'host', type: 'keyword' }],
        values: [],
        all_columns: [],
      });

      const { result, rerender } = renderHook(
        (props: { esqlQueries: string[]; savedTemplate: string | undefined }) =>
          useCustomContentHtml({ ...baseParams, ...props }),
        {
          initialProps: {
            esqlQueries: ['FROM logs | LIMIT 10'],
            savedTemplate: '<p>{{ rows.size }}</p>' as string | undefined,
          },
        }
      );
      await waitFor(() => expect([...result.current.columns.keys()]).toEqual(['host']));

      // Clicks must stop being checked against columns the panel no longer has.
      rerender(next);

      await waitFor(() => expect(result.current.columns.size).toBe(0));
    });

    it('ignores the columns of a fetch that was superseded before it finished', async () => {
      let finishFirst!: (response: Awaited<ReturnType<typeof fetchEsqlData>>) => void;
      mockFetchEsqlData
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishFirst = resolve;
            })
        )
        .mockResolvedValueOnce({
          columns: [{ name: 'fresh', type: 'long' }],
          values: [],
          all_columns: [],
        });

      const { result, rerender } = renderHook(
        ({ query }: { query: string }) =>
          useCustomContentHtml({ ...esqlParams, esqlQueries: [query] }),
        { initialProps: { query: 'FROM a | LIMIT 1' } }
      );
      // A new query aborts the first fetch, which is still waiting.
      rerender({ query: 'FROM b | LIMIT 1' });
      await waitFor(() => expect([...result.current.columns.keys()]).toEqual(['fresh']));

      finishFirst({ columns: [{ name: 'stale', type: 'keyword' }], values: [], all_columns: [] });
      await act(async () => {});

      expect([...result.current.columns.keys()]).toEqual(['fresh']);
    });

    it('scopes the interaction attributes of the template with a token that stays for the panel', async () => {
      const template = '<button data-cc-action="filter" data-cc-field="host">x</button>';
      const { result, rerender } = renderHook(
        ({ generationVersion }: { generationVersion: number }) =>
          useCustomContentHtml({ ...esqlParams, savedTemplate: template, generationVersion }),
        { initialProps: { generationVersion: 0 } }
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const { interactionNonce } = result.current;
      expect(interactionNonce).toMatch(/^[0-9a-f]{16}$/);
      // The data is filled into a template whose attributes already carry the token, so what the
      // data writes cannot.
      const [filledTemplate] = mockFillTemplate.mock.calls[0];
      expect(filledTemplate).toContain(`data-cc-${interactionNonce}-action="filter"`);
      expect(filledTemplate).not.toContain('data-cc-action');

      // A refetch must not change it, or the frame would reload on every refresh.
      rerender({ generationVersion: 1 });
      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(result.current.interactionNonce).toBe(interactionNonce);
    });

    it('uses another token for every panel that is shown', () => {
      const first = renderHook(() => useCustomContentHtml(baseParams)).result.current;
      const second = renderHook(() => useCustomContentHtml(baseParams)).result.current;
      expect(first.interactionNonce).not.toBe(second.interactionNonce);
    });

    describe('form controls', () => {
      const BUTTON =
        '<button data-cc-action="filter" data-cc-field="a" data-cc-value="b">x</button>';
      const LABEL = '<label for="t">tab</label>';
      const removedTags = (): string[] => {
        const [, options] = (DOMPurify.sanitize as jest.Mock).mock.calls.at(-1);
        return options.FORBID_TAGS;
      };

      it.each([
        [
          'removes them from a panel with an element to click, in a host that listens',
          BUTTON + LABEL,
          true,
          true,
        ],
        ['keeps them in a panel with nothing to click', LABEL, true, false],
        ['keeps them when the host does not listen', BUTTON + LABEL, false, false],
      ])('%s', async (_, savedTemplate, hostListens, removed) => {
        const { result } = renderHook(() =>
          useCustomContentHtml({ ...baseParams, savedTemplate, hostListens })
        );
        await waitFor(() => expect(result.current.html).toContain('<label'));

        expect(removedTags().includes('label')).toBe(removed);
        expect(result.current.listensToClicks).toBe(removed);
      });
    });

    it('scopes the attributes of a static panel too', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({
          ...baseParams,
          savedTemplate: '<button data-cc-action="filter">x</button>',
        })
      );
      await waitFor(() => expect(result.current.html).toContain('<button'));
      expect(result.current.html).toContain(`data-cc-${result.current.interactionNonce}-action`);
    });

    it('refetches only when the additional queries change, not when the list is rebuilt', async () => {
      const { result, rerender } = renderHook(
        ({ queries }) =>
          useCustomContentHtml({
            ...esqlParams,
            esqlQueries: [...esqlParams.esqlQueries, ...queries],
          }),
        { initialProps: { queries: ['FROM metrics'] } }
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      const fetches = mockFetchEsqlData.mock.calls.length;

      rerender({ queries: ['FROM metrics'] });
      expect(mockFetchEsqlData).toHaveBeenCalledTimes(fetches);

      rerender({ queries: ['FROM other'] });
      await waitFor(() => expect(mockFetchEsqlData.mock.calls.length).toBeGreaterThan(fetches));
    });

    it('fails the whole panel when one of the queries fails', async () => {
      mockFetchEsqlData
        .mockResolvedValueOnce({ columns: [], values: [], all_columns: [] })
        .mockRejectedValueOnce(new Error('second query failed'));

      const { result } = renderHook(() =>
        useCustomContentHtml({
          ...esqlParams,
          esqlQueries: [...esqlParams.esqlQueries, 'FROM bad'],
        })
      );

      await waitFor(() => expect(result.current.error).toBe('Query 2 failed: second query failed'));
    });

    it('surfaces a fetch error', async () => {
      mockFetchEsqlData.mockRejectedValue(new Error('index not found'));

      const { result } = renderHook(() => useCustomContentHtml(esqlParams));

      await waitFor(() => expect(result.current.error).toBe('index not found'));
      expect(result.current.isLoading).toBe(false);
    });

    it("fetches in the host's search session, against the session's now", async () => {
      const sessionStart = new Date('2024-03-10T12:00:00.000Z');
      const services = { ...mockServices, getNow: () => sessionStart };
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...esqlParams, services, searchSessionId: 'session-1' })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ searchSessionId: 'session-1', now: sessionStart })
      );
    });

    it('refetches in a new search session, and not again for the same one', async () => {
      const { result, rerender } = renderHook(
        ({ searchSessionId }) => useCustomContentHtml({ ...esqlParams, searchSessionId }),
        { initialProps: { searchSessionId: 'session-1' } }
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockFetchEsqlData).toHaveBeenCalledTimes(1);

      rerender({ searchSessionId: 'session-1' });
      expect(mockFetchEsqlData).toHaveBeenCalledTimes(1);

      rerender({ searchSessionId: 'session-2' });
      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFetchEsqlData).toHaveBeenLastCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ searchSessionId: 'session-2' })
      );
    });
  });

  describe('a panel whose template shows its other queries as loading', () => {
    type EsqlResponse = Awaited<ReturnType<typeof fetchEsqlData>>;
    const columns = [{ name: 'n', type: 'long' }];
    const params = {
      ...baseParams,
      esqlQueries: ['FROM a', 'FROM b'],
      savedTemplate: '{% if queries[1].loading %}…{% endif %}',
    };
    let finishSecond: (response: EsqlResponse) => void;

    beforeEach(() => {
      mockFetchEsqlData.mockImplementation((_search, _http, query) =>
        query === 'FROM a'
          ? Promise.resolve({ columns, values: [[1]], all_columns: columns })
          : new Promise<EsqlResponse>((resolve) => {
              finishSecond = resolve;
            })
      );
      mockFillTemplate.mockImplementation(async (_template, datasets) =>
        datasets.some(({ loading }) => loading) ? '<p>partial</p>' : '<p>final</p>'
      );
    });

    it('renders the first query while the others load, and stays loading until they return', async () => {
      mockHasLoadingStates.mockResolvedValue(true);
      const { result } = renderHook(() => useCustomContentHtml(params));

      await waitFor(() => expect(result.current.html).toContain('partial'));
      expect(result.current.isLoading).toBe(true);
      expect(mockFillTemplate).toHaveBeenCalledWith(expect.any(String), [
        { columns, rows: [[1]] },
        { columns: [], rows: [], loading: true },
      ]);
      expect([...result.current.columns.keys()]).toEqual(['n']);

      act(() => finishSecond({ columns, values: [[2]], all_columns: columns }));

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.html).toContain('final');
    });

    it('keeps the final render when the partial one finishes after it', async () => {
      mockHasLoadingStates.mockResolvedValue(true);
      let finishPartial!: (html: string) => void;
      mockFillTemplate.mockImplementation((_template, datasets) =>
        datasets.some(({ loading }) => loading)
          ? new Promise<string>((resolve) => {
              finishPartial = resolve;
            })
          : Promise.resolve('<p>final</p>')
      );
      const { result } = renderHook(() => useCustomContentHtml(params));

      await waitFor(() => expect(mockFillTemplate).toHaveBeenCalledTimes(1));
      act(() => finishSecond({ columns, values: [[2]], all_columns: columns }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => finishPartial('<p>partial</p>'));

      expect(result.current.html).toContain('final');
    });

    it('keeps the current render on a refetch until every query returns', async () => {
      mockHasLoadingStates.mockResolvedValue(true);
      const { result, rerender } = renderHook((props) => useCustomContentHtml(props), {
        initialProps: params,
      });
      await waitFor(() => expect(result.current.html).toContain('partial'));
      act(() => finishSecond({ columns, values: [[2]], all_columns: columns }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      mockFillTemplate.mockClear();

      rerender({ ...params, timeRange: { from: 'now-1h', to: 'now' } });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(4));
      await act(async () => {});
      expect(result.current.isLoading).toBe(true);
      expect(mockFillTemplate).not.toHaveBeenCalled();
      expect(result.current.html).toContain('final');

      act(() => finishSecond({ columns, values: [[3]], all_columns: columns }));

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockFillTemplate).toHaveBeenCalledTimes(1);
    });

    it('renders once, with every query, when the template has no loading states', async () => {
      const { result } = renderHook(() => useCustomContentHtml(params));

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFillTemplate).not.toHaveBeenCalled();

      act(() => finishSecond({ columns, values: [[2]], all_columns: columns }));

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockFillTemplate).toHaveBeenCalledTimes(1);
      expect(result.current.html).toContain('final');
    });

    it('does not read the template of a panel with one query', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...params, esqlQueries: ['FROM a'] })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockHasLoadingStates).not.toHaveBeenCalled();
    });
  });

  describe('abort on unmount', () => {
    it('aborts the inflight ES|QL fetch when the hook unmounts', async () => {
      let capturedSignal: AbortSignal | undefined;
      mockFetchEsqlData.mockImplementation((_search, _http, _query, _timeRange, signal) => {
        capturedSignal = signal;
        return new Promise(() => {}); // never resolves
      });

      const esqlParams = {
        ...baseParams,
        esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
        savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
      };

      const { unmount } = renderHook(() => useCustomContentHtml(esqlParams));
      unmount();

      expect(capturedSignal?.aborted).toBe(true);
    });
  });

  describe('timepicker change re-fetches ES|QL panels', () => {
    it('re-calls fetchEsqlData when timeRange changes on a panel with a stored template', async () => {
      const esqlParams = {
        ...baseParams,
        esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
        savedTemplate:
          '<html><body>{% for row in rows %}<p>{{ row["revenue"].value }}</p>{% endfor %}</body></html>',
      };

      const { rerender } = renderHook(
        ({ timeRange }: { timeRange: TimeRange | undefined }) =>
          useCustomContentHtml({ ...esqlParams, timeRange }),
        { initialProps: { timeRange: undefined as TimeRange | undefined } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ timeRange: { from: 'now-7d', to: 'now' } });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFetchEsqlData).toHaveBeenLastCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        { from: 'now-7d', to: 'now' },
        expect.any(AbortSignal),
        expect.objectContaining({
          isApproximate: false,
          projectRouting: undefined,
          query: undefined,
          filters: undefined,
        })
      );
    });
  });

  describe('generationVersion refresh', () => {
    it('re-calls fetchEsqlData when generationVersion increments on a panel with a stored template', async () => {
      const esqlParams = {
        ...baseParams,
        esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
        savedTemplate:
          '<html><body>{% for row in rows %}<p>{{ row["revenue"].value }}</p>{% endfor %}</body></html>',
      };

      const { rerender } = renderHook(
        ({ version }: { version: number }) =>
          useCustomContentHtml({ ...esqlParams, generationVersion: version }),
        { initialProps: { version: 0 } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ version: 1 });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
    });
  });

  describe('theme change does not re-fetch ES|QL', () => {
    it('does not call fetchEsqlData again when only colorMode changes', async () => {
      const esqlParams = {
        ...baseParams,
        esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
        savedTemplate:
          '<html><head></head><body>{% for row in rows %}<p>{{ row["revenue"].value }}</p>{% endfor %}</body></html>',
      };

      const { rerender } = renderHook(
        ({ colorMode }: { colorMode: EuiThemeColorModeStandard }) =>
          useCustomContentHtml({ ...esqlParams, colorMode }),
        { initialProps: { colorMode: 'LIGHT' as EuiThemeColorModeStandard } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ colorMode: 'DARK' });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));
    });

    it('updates html with new CSS vars when colorMode changes without re-fetching', async () => {
      const esqlParams = {
        ...baseParams,
        savedTemplate: '<html><head></head><body><p>hello</p></body></html>',
      };

      const { result, rerender } = renderHook(
        ({ colorMode }: { colorMode: EuiThemeColorModeStandard }) =>
          useCustomContentHtml({ ...esqlParams, colorMode }),
        { initialProps: { colorMode: 'LIGHT' as EuiThemeColorModeStandard } }
      );

      await waitFor(() => expect(result.current.html).toContain('--cc-color-text'));

      const lightHtml = result.current.html;

      rerender({ colorMode: 'DARK' });

      await waitFor(() => expect(result.current.html).not.toBe(lightHtml));
      expect(result.current.html).toContain('--cc-color-text');
      expect(mockFetchEsqlData).not.toHaveBeenCalled();
    });
  });

  describe('CSS custom properties in rendered html', () => {
    it('injects --cc-color-text and other theme vars into the final html', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({
          ...baseParams,
          savedTemplate: '<html><head></head><body><p>hello</p></body></html>',
        })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.html).toContain('--cc-color-text');
      expect(result.current.html).toContain('--cc-color-background');
      expect(result.current.html).toContain('--cc-color-surface');
    });
  });

  describe('filters — unified search bar filters', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
      savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
    };
    const activeFilters = [
      {
        meta: { index: 'logs-*', negate: false },
        query: { match_phrase: { 'host.name': 'prod' } },
      },
    ] satisfies Filter[];

    it('passes filters to fetchEsqlData when provided', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...esqlParams, filters: activeFilters })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ filters: activeFilters })
      );
    });

    it('re-fetches when filters change', async () => {
      const { rerender } = renderHook(
        ({ filters }: { filters: Filter[] | undefined }) =>
          useCustomContentHtml({ ...esqlParams, filters }),
        { initialProps: { filters: undefined as Filter[] | undefined } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ filters: activeFilters });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFetchEsqlData).toHaveBeenLastCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ filters: activeFilters })
      );
    });
  });

  describe('waiting for the fetch context', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | WHERE region == ?region | STATS c = COUNT(*)'],
      savedTemplate: '{% for row in rows %}{{ row["c"].value }}{% endfor %}',
    };
    const variables = [{ key: 'region', value: 'All', type: ESQLVariableType.VALUES }];

    it('stays loading without fetching until the fetch context is ready, then fetches once with it', async () => {
      interface Props {
        isFetchContextReady: boolean;
        esqlVariables: typeof variables | undefined;
      }
      const { result, rerender } = renderHook(
        ({ isFetchContextReady, esqlVariables }: Props) =>
          useCustomContentHtml({ ...esqlParams, isFetchContextReady, esqlVariables }),
        { initialProps: { isFetchContextReady: false, esqlVariables: undefined } as Props }
      );

      await waitFor(() => expect(result.current.isLoading).toBe(true));
      expect(mockFetchEsqlData).not.toHaveBeenCalled();
      expect(result.current.error).toBeUndefined();

      rerender({ isFetchContextReady: true, esqlVariables: variables });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockFetchEsqlData).toHaveBeenCalledTimes(1);
      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ esqlVariables: variables })
      );
    });

    it('is loading from its first render, so a host never sees it as done before it fetches', () => {
      const firstValues: boolean[] = [];
      renderHook(() => {
        const result = useCustomContentHtml({ ...esqlParams, isFetchContextReady: false });
        firstValues.push(result.isLoading);
        return result;
      });

      expect(firstValues[0]).toBe(true);
      expect(firstValues).not.toContain(false);
    });

    it('renders a static panel right away, since it fetches nothing', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({
          ...baseParams,
          savedTemplate: VALID_HTML,
          isFetchContextReady: false,
        })
      );

      await waitFor(() => expect(result.current.html).not.toBe(''));
      expect(result.current.isLoading).toBe(false);
      expect(mockFetchEsqlData).not.toHaveBeenCalled();
    });
  });

  describe('esqlVariables — dashboard ES|QL control variables', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
      savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
    };
    const variables = [
      { key: '?threshold', value: 100, type: ESQLVariableType.VALUES },
      { key: '?env', value: 'production', type: ESQLVariableType.VALUES },
    ];

    it('passes esqlVariables to fetchEsqlData when provided', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...esqlParams, esqlVariables: variables })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ esqlVariables: variables })
      );
    });

    it('re-fetches when esqlVariables change', async () => {
      type Vars = typeof variables | undefined;
      const { rerender } = renderHook(
        ({ esqlVariables }: { esqlVariables: Vars }) =>
          useCustomContentHtml({ ...esqlParams, esqlVariables }),
        { initialProps: { esqlVariables: undefined as Vars } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ esqlVariables: variables });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFetchEsqlData).toHaveBeenLastCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ esqlVariables: variables })
      );
    });
  });

  describe('isInteractive — read-only views', () => {
    it('does not re-fetch when the dashboard switches to a non-interactive view', async () => {
      const { rerender } = renderHook(
        ({ isInteractive }: { isInteractive: boolean }) =>
          useCustomContentHtml({
            ...baseParams,
            esqlQueries: ['FROM logs | LIMIT 10'],
            savedTemplate: '<p>hello</p>',
            isInteractive,
          }),
        { initialProps: { isInteractive: true } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ isInteractive: false });

      expect(mockFetchEsqlData).toHaveBeenCalledTimes(1);
    });
  });

  describe('requestAdapter — Inspect', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
      savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
    };

    it('passes the adapter to fetchEsqlData so the request can be inspected', async () => {
      const requestAdapter = new RequestAdapter();
      const { result } = renderHook(() => useCustomContentHtml({ ...esqlParams, requestAdapter }));

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ requestAdapter })
      );
    });

    it('does not refetch when the component rerenders with the same adapter', async () => {
      const requestAdapter = new RequestAdapter();
      const { result, rerender } = renderHook(() =>
        useCustomContentHtml({ ...esqlParams, requestAdapter })
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      rerender();

      expect(mockFetchEsqlData).toHaveBeenCalledTimes(1);
    });
  });

  describe('projectRouting — project routing context', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
      savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
    };
    const routing = 'my-project';

    it('passes projectRouting to fetchEsqlData when provided', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...esqlParams, projectRouting: routing })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ projectRouting: routing })
      );
    });

    it('re-fetches when projectRouting changes', async () => {
      const { rerender } = renderHook(
        ({ projectRouting }: { projectRouting: string | undefined }) =>
          useCustomContentHtml({ ...esqlParams, projectRouting }),
        { initialProps: { projectRouting: undefined as string | undefined } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ projectRouting: routing });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFetchEsqlData).toHaveBeenLastCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ projectRouting: routing })
      );
    });
  });

  describe('isApproximate — approximation switch', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
      savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
    };

    it('passes isApproximate=true to fetchEsqlData when the switch is on', async () => {
      const { result } = renderHook(() =>
        useCustomContentHtml({ ...esqlParams, isApproximate: true })
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ isApproximate: true })
      );
    });

    it('re-fetches when isApproximate toggles', async () => {
      const { rerender } = renderHook(
        ({ isApproximate }: { isApproximate: boolean }) =>
          useCustomContentHtml({ ...esqlParams, isApproximate }),
        { initialProps: { isApproximate: false } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ isApproximate: true });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFetchEsqlData).toHaveBeenLastCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ isApproximate: true })
      );
    });
  });

  describe('query — KQL search bar', () => {
    const esqlParams = {
      ...baseParams,
      esqlQueries: ['FROM logs | STATS revenue = SUM(amount)'],
      savedTemplate: '{% for row in rows %}{{ row["revenue"].value }}{% endfor %}',
    };
    const kqlQuery: Query = { language: 'kuery', query: 'host.name: prod' };

    it('passes query to fetchEsqlData when provided', async () => {
      const { result } = renderHook(() => useCustomContentHtml({ ...esqlParams, query: kqlQuery }));

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(mockFetchEsqlData).toHaveBeenCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ query: kqlQuery })
      );
    });

    it('re-fetches when query changes', async () => {
      const { rerender } = renderHook(
        ({ query }: { query: Query | undefined }) => useCustomContentHtml({ ...esqlParams, query }),
        { initialProps: { query: undefined as Query | undefined } }
      );

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(1));

      rerender({ query: kqlQuery });

      await waitFor(() => expect(mockFetchEsqlData).toHaveBeenCalledTimes(2));
      expect(mockFetchEsqlData).toHaveBeenLastCalledWith(
        mockSearch,
        mockHttp,
        esqlParams.esqlQueries[0],
        undefined,
        expect.any(AbortSignal),
        expect.objectContaining({ query: kqlQuery })
      );
    });
  });
});
