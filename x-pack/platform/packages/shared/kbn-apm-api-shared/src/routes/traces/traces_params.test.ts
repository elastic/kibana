/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expectParseError, expectParseSuccess } from '@kbn/zod-helpers/v4';
import { rootTransactionByTraceIdRoute } from './root_transaction_by_trace_id';
import { spanFromTraceByIdRoute } from './span_from_trace_by_id';
import { tracesRoute } from './traces';
import {
  TRACES_LATENCY_MAP_MAX_COLUMNS,
  TRACES_LATENCY_MAP_MAX_ROWS,
  tracesLatencyMapCellsRoute,
  tracesLatencyMapStatsRoute,
} from './traces_latency_map';
import { transactionByIdRoute } from './transaction_by_id';
import { transactionByNameRoute } from './transaction_by_name';
import { transactionFromTraceByIdRoute } from './transaction_from_trace_by_id';
import { unifiedTraceSpanRoute } from './unified_trace_span';
import { unifiedTracesByIdErrorsRoute } from './unified_traces_by_id_errors';
import { unifiedTracesByIdSummaryRoute } from './unified_traces_by_id_summary';
import { unifiedTracesByIdRoute } from './unified_traces_by_id';
import { unifiedTracesRootSpanRoute } from './unified_traces_root_span';

describe('rootTransactionByTraceIdRoute params', () => {
  it('accepts a traceId and range query', () => {
    const result = rootTransactionByTraceIdRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing traceId', () => {
    expectParseError(
      rootTransactionByTraceIdRoute.params!.safeParse({
        path: {},
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});

describe('spanFromTraceByIdRoute params', () => {
  it('accepts a traceId/spanId and range query', () => {
    const result = spanFromTraceByIdRoute.params!.safeParse({
      path: { traceId: 'abc', spanId: 'def' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('accepts an optional parentTransactionId', () => {
    const result = spanFromTraceByIdRoute.params!.safeParse({
      path: { traceId: 'abc', spanId: 'def' },
      query: {
        start: '2021-01-01T00:00:00.000Z',
        end: '2021-01-02T00:00:00.000Z',
        parentTransactionId: 'ghi',
      },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing spanId', () => {
    expectParseError(
      spanFromTraceByIdRoute.params!.safeParse({
        path: { traceId: 'abc' },
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});

describe('tracesRoute params', () => {
  it('accepts environment/kuery/range/probability query', () => {
    const result = tracesRoute.params!.safeParse({
      query: {
        environment: 'production',
        kuery: '',
        start: '2021-01-01T00:00:00.000Z',
        end: '2021-01-02T00:00:00.000Z',
        probability: '0.5',
      },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing environment', () => {
    expectParseError(
      tracesRoute.params!.safeParse({
        query: {
          kuery: '',
          start: '2021-01-01T00:00:00.000Z',
          end: '2021-01-02T00:00:00.000Z',
          probability: '0.5',
        },
      })
    );
  });

  describe('with a selection of the latency map', () => {
    const query = {
      environment: 'production',
      kuery: '',
      start: '2021-01-01T00:00:00.000Z',
      end: '2021-01-02T00:00:00.000Z',
      probability: '1',
    };

    it('has no selection when none is given', () => {
      const result = tracesRoute.params!.safeParse({ query });
      expectParseSuccess(result);
      expect(result.data?.query).toEqual({
        environment: 'production',
        kuery: '',
        start: Date.parse(query.start),
        end: Date.parse(query.end),
        probability: 1,
      });
    });

    it('reads the window as epoch milliseconds, the durations as numbers and the outcome as a boolean', () => {
      const result = tracesRoute.params!.safeParse({
        query: {
          ...query,
          selectionStart: '2021-01-01T10:00:00.000Z',
          selectionEnd: '2021-01-01T10:05:00.000Z',
          selectionMinDuration: '1500.5',
          selectionMaxDuration: '90000',
          selectionFailedOnly: 'true',
        },
      });
      expectParseSuccess(result);
      expect(result.data?.query).toMatchObject({
        selectionStart: Date.parse('2021-01-01T10:00:00.000Z'),
        selectionEnd: Date.parse('2021-01-01T10:05:00.000Z'),
        selectionMinDuration: 1500.5,
        selectionMaxDuration: 90000,
        selectionFailedOnly: true,
      });
    });

    it('accepts a part of a selection', () => {
      expectParseSuccess(
        tracesRoute.params!.safeParse({ query: { ...query, selectionMinDuration: '0' } })
      );
    });

    it('rejects a duration that is not one', () => {
      expectParseError(
        tracesRoute.params!.safeParse({ query: { ...query, selectionMinDuration: 'fast' } })
      );
      expectParseError(
        tracesRoute.params!.safeParse({ query: { ...query, selectionMaxDuration: '-1' } })
      );
    });
  });
});

describe('tracesLatencyMapStatsRoute params', () => {
  it('accepts environment/kuery/range query', () => {
    expectParseSuccess(
      tracesLatencyMapStatsRoute.params!.safeParse({
        query: {
          environment: 'production',
          kuery: 'service.name: cart',
          start: '2021-01-01T00:00:00.000Z',
          end: '2021-01-02T00:00:00.000Z',
        },
      })
    );
  });

  it('rejects a missing range', () => {
    expectParseError(
      tracesLatencyMapStatsRoute.params!.safeParse({
        query: { environment: 'production', kuery: '' },
      })
    );
  });
});

describe('tracesLatencyMapCellsRoute params', () => {
  const MINUTE = 60_000;
  const start = Date.parse('2021-01-01T00:00:00.000Z');
  const body = {
    environment: 'production',
    kuery: '',
    start: '2021-01-01T00:00:00.000Z',
    end: '2021-01-01T01:00:00.000Z',
    fromMs: start,
    binMs: MINUTE,
    bins: 60,
    rowEdges: [100, 300.5, 1000],
  };
  const parse = (overrides: Partial<typeof body> = {}) =>
    tracesLatencyMapCellsRoute.params!.safeParse({ body: { ...body, ...overrides } });

  it('accepts the columns and the rows of a map', () => {
    const result = parse();
    expectParseSuccess(result);
    expect(result.data?.body).toMatchObject({ start, fromMs: start, bins: 60 });
  });

  it('accepts a first column that starts before the range, as alignment puts it', () => {
    expectParseSuccess(
      parse({ start: '2021-01-01T00:00:12.552Z', end: '2021-01-01T00:59:40.000Z' })
    );
  });

  it('rejects rows that are not ascending, and no rows', () => {
    expectParseError(parse({ rowEdges: [300, 100] }));
    expectParseError(parse({ rowEdges: [100, 100] }));
    expectParseError(parse({ rowEdges: [] }));
  });

  it('rejects more rows or columns than a map has', () => {
    expectParseError(
      parse({ rowEdges: Array.from({ length: TRACES_LATENCY_MAP_MAX_ROWS + 1 }, (_, i) => i) })
    );
    expectParseError(
      parse({
        binMs: 1000,
        bins: TRACES_LATENCY_MAP_MAX_COLUMNS + 1,
        end: '2021-01-01T00:05:00.000Z',
      })
    );
  });

  it('rejects columns that are not aligned to their width', () => {
    expectParseError(parse({ fromMs: start + 1 }));
  });

  it('rejects columns that do not cover the range, which would count outside the map', () => {
    expectParseError(parse({ bins: 30 }));
    expectParseError(parse({ fromMs: start + MINUTE }));
    // A second a column over a day would be 86,400 buckets for 60 columns.
    expectParseError(parse({ binMs: 1000, end: '2021-01-02T00:00:00.000Z' }));
  });
});

describe('transactionByIdRoute params', () => {
  it('accepts a transactionId and range query', () => {
    const result = transactionByIdRoute.params!.safeParse({
      path: { transactionId: 'abc' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing transactionId', () => {
    expectParseError(
      transactionByIdRoute.params!.safeParse({
        path: {},
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});

describe('transactionByNameRoute params', () => {
  it('accepts transactionName/serviceName and range query', () => {
    const result = transactionByNameRoute.params!.safeParse({
      query: {
        transactionName: 'GET /api',
        serviceName: 'opbeans-java',
        start: '2021-01-01T00:00:00.000Z',
        end: '2021-01-02T00:00:00.000Z',
      },
    });

    expectParseSuccess(result);
  });

  it('accepts an optional environment', () => {
    const result = transactionByNameRoute.params!.safeParse({
      query: {
        transactionName: 'GET /api',
        serviceName: 'opbeans-java',
        environment: 'production',
        start: '2021-01-01T00:00:00.000Z',
        end: '2021-01-02T00:00:00.000Z',
      },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing serviceName', () => {
    expectParseError(
      transactionByNameRoute.params!.safeParse({
        query: {
          transactionName: 'GET /api',
          start: '2021-01-01T00:00:00.000Z',
          end: '2021-01-02T00:00:00.000Z',
        },
      })
    );
  });
});

describe('transactionFromTraceByIdRoute params', () => {
  it('accepts a traceId/transactionId and range query', () => {
    const result = transactionFromTraceByIdRoute.params!.safeParse({
      path: { traceId: 'abc', transactionId: 'def' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing transactionId', () => {
    expectParseError(
      transactionFromTraceByIdRoute.params!.safeParse({
        path: { traceId: 'abc' },
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});

describe('unifiedTraceSpanRoute params', () => {
  it('accepts a traceId/spanId and range query', () => {
    const result = unifiedTraceSpanRoute.params!.safeParse({
      path: { traceId: 'abc', spanId: 'def' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing traceId', () => {
    expectParseError(
      unifiedTraceSpanRoute.params!.safeParse({
        path: { spanId: 'def' },
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});

describe('unifiedTracesByIdErrorsRoute params', () => {
  it('accepts a traceId and range query', () => {
    const result = unifiedTracesByIdErrorsRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('accepts an optional docId', () => {
    const result = unifiedTracesByIdErrorsRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: {
        start: '2021-01-01T00:00:00.000Z',
        end: '2021-01-02T00:00:00.000Z',
        docId: 'doc-1',
      },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing traceId', () => {
    expectParseError(
      unifiedTracesByIdErrorsRoute.params!.safeParse({
        path: {},
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});

describe('unifiedTracesByIdSummaryRoute params', () => {
  it('accepts a traceId and range query', () => {
    const result = unifiedTracesByIdSummaryRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('accepts optional maxTraceItems/docId and coerces maxTraceItems to a number', () => {
    const result = unifiedTracesByIdSummaryRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: {
        start: '2021-01-01T00:00:00.000Z',
        end: '2021-01-02T00:00:00.000Z',
        maxTraceItems: '500',
        docId: 'doc-1',
      },
    });

    expectParseSuccess(result);
    if (result.success) {
      expect(result.data.query.maxTraceItems).toBe(500);
    }
  });

  it('rejects a missing traceId', () => {
    expectParseError(
      unifiedTracesByIdSummaryRoute.params!.safeParse({
        path: {},
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});

describe('unifiedTracesByIdRoute params', () => {
  it('accepts a traceId and range query', () => {
    const result = unifiedTracesByIdRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('accepts optional serviceName/entryTransactionId/ecsOnly and coerces ecsOnly to a boolean', () => {
    const result = unifiedTracesByIdRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: {
        start: '2021-01-01T00:00:00.000Z',
        end: '2021-01-02T00:00:00.000Z',
        serviceName: 'opbeans-java',
        entryTransactionId: 'def',
        ecsOnly: 'true',
      },
    });

    expectParseSuccess(result);
    if (result.success) {
      expect(result.data.query.ecsOnly).toBe(true);
    }
  });

  it('rejects an invalid ecsOnly value', () => {
    expectParseError(
      unifiedTracesByIdRoute.params!.safeParse({
        path: { traceId: 'abc' },
        query: {
          start: '2021-01-01T00:00:00.000Z',
          end: '2021-01-02T00:00:00.000Z',
          ecsOnly: 'not-a-boolean',
        },
      })
    );
  });
});

describe('unifiedTracesRootSpanRoute params', () => {
  it('accepts a traceId and range query', () => {
    const result = unifiedTracesRootSpanRoute.params!.safeParse({
      path: { traceId: 'abc' },
      query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
    });

    expectParseSuccess(result);
  });

  it('rejects a missing traceId', () => {
    expectParseError(
      unifiedTracesRootSpanRoute.params!.safeParse({
        path: {},
        query: { start: '2021-01-01T00:00:00.000Z', end: '2021-01-02T00:00:00.000Z' },
      })
    );
  });
});
