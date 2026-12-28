/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { Feature, QueryLink } from '@kbn/significant-events-schema';
import type { DependencyEdge } from '../../../common/dependency_map';
import type { CaseDetection } from '../../../common/detection_case';
import { TRIAGER_BATCH_MAX } from '../../../common/detection_triager_answer';
import { DependencyMap } from '../dependency_map/tokens';
import type { AccountScope } from '../engine/account_scope';
import { KnowledgeIndicators, Sources } from '../engine/tokens';
import { GROUNDING_BOUNDS } from '../grounding/grounding_limits';
import type { DetectionAccountService } from '../service_account/detection_account';
import { summarizeLogs } from '../grounding/summarize/summarize_logs';
import { groundBatchEvidence } from './ground_batch_evidence';
import { DetectionCaseBuilder } from './detection_case_builder';

jest.mock('../grounding/summarize/summarize_logs');

const KNOWLEDGE_INDICATOR = {
  source_id: 'source-1',
  rule_backed: true,
  rule_id: 'rule-1',
  query: {
    id: 'checkout-errors',
    title: 'Checkout errors',
    description: 'Checkout logged an error',
    type: 'match',
    features: [{ id: 'checkout' }],
    esql: { query: 'FROM logs-* | WHERE service.name == "checkout"' },
  },
} as unknown as QueryLink;

const CHECKOUT_SERVICE = {
  id: 'checkout',
  source_id: 'source-1',
  type: 'entity',
  subtype: 'service',
  title: 'Checkout',
  properties: { name: 'checkout' },
} as unknown as Feature;

const PAYMENT_KNOWLEDGE_INDICATOR = {
  source_id: 'source-1',
  rule_backed: true,
  rule_id: 'rule-2',
  query: {
    id: 'payment-errors',
    title: 'Payment errors',
    description: 'Payment logged an error',
    type: 'match',
    features: [{ id: 'payment' }],
    esql: { query: 'FROM logs-* | WHERE service.name == "payment"' },
  },
} as unknown as QueryLink;

const PAYMENT_SERVICE = {
  ...CHECKOUT_SERVICE,
  id: 'payment',
  title: 'Payment',
  properties: { name: 'payment' },
} as unknown as Feature;

const ORDERS_KNOWLEDGE_INDICATOR = {
  source_id: 'source-1',
  rule_backed: true,
  rule_id: 'rule-3',
  query: {
    id: 'orders-errors',
    title: 'Orders errors',
    description: 'Orders logged an error',
    type: 'match',
    features: [{ id: 'orders' }],
    esql: { query: 'FROM logs-* | WHERE service.name == "orders"' },
  },
} as unknown as QueryLink;

const ORDERS_SERVICE = {
  ...CHECKOUT_SERVICE,
  id: 'orders',
  title: 'Orders',
  properties: { name: 'orders' },
} as unknown as Feature;

const CART_KNOWLEDGE_INDICATOR = {
  source_id: 'source-1',
  rule_backed: true,
  rule_id: 'rule-4',
  query: {
    id: 'cart-errors',
    title: 'Cart errors',
    description: 'Cart logged an error',
    type: 'match',
    features: [{ id: 'cart' }],
    esql: { query: 'FROM logs-* | WHERE service.name == "cart"' },
  },
} as unknown as QueryLink;

const CART_SERVICE = {
  ...CHECKOUT_SERVICE,
  id: 'cart',
  title: 'Cart',
  properties: { name: 'cart' },
} as unknown as Feature;

const CHECKOUT_CALLS_PAYMENT: DependencyEdge = {
  source: 'checkout',
  target: 'payment',
  kind: 'ki',
  corroborated: false,
  observed_at: Date.parse('2026-11-13T10:00:00.000Z'),
};

const detection = (overrides: Partial<CaseDetection> = {}): CaseDetection => ({
  '@timestamp': '2026-11-13T10:05:00.000Z',
  detection_id: 'detection-1',
  rule_uuid: 'rule-1',
  rule_name: 'Checkout errors',
  source_id: 'source-1',
  change_point_type: 'spike',
  p_value: 0.001,
  change_point_at: '2026-11-13T10:00:00.000Z',
  ...overrides,
});

const setup = ({
  canManage = true,
  edges = [],
  cpsEnabled,
}: { canManage?: boolean; edges?: DependencyEdge[]; cpsEnabled?: boolean } = {}) => {
  const request = httpServerMock.createKibanaRequest();
  const asDetectionEngineAccount = jest.fn(({ fn }) => fn(request));
  const account = {
    canManageNightshift: jest.fn().mockResolvedValue(canManage),
    assertServiceAccountActsForSpace: jest.fn().mockResolvedValue(undefined),
    asDetectionEngineAccount,
  } as unknown as DetectionAccountService;
  const knowledge = {
    listQueries: jest
      .fn()
      .mockResolvedValue([
        KNOWLEDGE_INDICATOR,
        PAYMENT_KNOWLEDGE_INDICATOR,
        ORDERS_KNOWLEDGE_INDICATOR,
        CART_KNOWLEDGE_INDICATOR,
      ]),
    listFeatures: jest
      .fn()
      .mockResolvedValue([CHECKOUT_SERVICE, PAYMENT_SERVICE, ORDERS_SERVICE, CART_SERVICE]),
  };
  const dependencyMap = {
    edgesOf: jest.fn().mockResolvedValue({ edges, coverage: 'complete', in_topology: true }),
    neighborhoodOf: jest.fn(),
  };
  const tokens = new Map<unknown, unknown>([
    [KnowledgeIndicators, knowledge],
    [DependencyMap, dependencyMap],
    [Sources, { list: async () => [{ id: 'source-1', view_name: '$.view-1' }] }],
  ]);
  const accountScope = {
    run: jest.fn(({ fn }) => fn({ get: (token: unknown) => tokens.get(token) })),
  } as unknown as AccountScope;
  const elasticsearch = elasticsearchServiceMock.createStart();
  const builder = new DetectionCaseBuilder(
    account,
    accountScope,
    cpsEnabled === undefined
      ? undefined
      : ({ getCpsEnabled: () => cpsEnabled } as unknown as CPSServerSetup),
    loggingSystemMock.createLogger(),
    elasticsearch
  );
  return { builder, request, elasticsearch, asDetectionEngineAccount, dependencyMap };
};

describe('DetectionCaseBuilder', () => {
  it("builds the detection's case with its evidence planned as a query, and runs none", async () => {
    const { builder, request } = setup();

    const {
      cases: [data],
    } = await builder.buildBatch({ request, spaceId: 'default', detections: [detection()] });

    expect(data).toMatchObject({ source_id: 'source-1', detection_id: 'detection-1' });
    expect(data.case.kind).toBe('new_event');
    expect(data.case.evidence).toEqual([
      expect.objectContaining({ id: 'E1', query: expect.stringContaining('FROM') }),
    ]);
    expect(data).not.toHaveProperty('rows');
  });

  it('reads each required query once as the viewer with its series and history', async () => {
    const { builder, request, elasticsearch } = setup();
    const batch = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    const { cases } = batch;
    const read = jest.mocked(summarizeLogs).mockReset().mockResolvedValue({ status: 'empty' });
    const original = cases[0].case.evidence[0];
    const shared = {
      ...original,
      same_as: { detection_id: cases[0].detection_id, evidence_id: 'E1' },
    };
    const summaries = await builder.groundBatch(request, 'default', {
      plan: { asOf: Date.now(), detections: [detection(), detection({ detection_id: 'repeat' })] },
      cases: [...cases, { detection_id: 'repeat', case: { evidence: [shared] } }],
    });
    expect(elasticsearch.client.asScoped).toHaveBeenCalledWith(request);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        esClient: elasticsearch.client.asScoped.mock.results[0].value.asCurrentUser,
        scope: expect.objectContaining({
          seriesQuery: expect.any(String),
          history: { query: expect.any(String), dataStartQuery: expect.any(String) },
        }),
      })
    );
    expect(summaries.get(original)).toEqual({ status: 'empty' });
    expect(summaries.has(shared)).toBe(false);
  });

  it('checks read privileges again and refuses altered side queries before reading logs', async () => {
    const { builder, request } = setup();
    const batch = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    const denied = setup({ canManage: false });
    const read = jest.mocked(summarizeLogs).mockReset();
    await expect(denied.builder.groundBatch(denied.request, 'default', batch)).rejects.toThrow();
    await expect(
      denied.builder.groundBatch(denied.request, 'default', { cases: batch.cases })
    ).rejects.toThrow();
    expect(await builder.groundBatch(request, 'default', { cases: batch.cases })).toEqual(
      new Map()
    );
    expect(read).not.toHaveBeenCalled();
    batch.cases[0].case.evidence[0].history = {
      query: 'FROM other',
      data_start_query: 'FROM other',
    };
    await expect(builder.groundBatch(request, 'default', batch)).rejects.toThrow(/plan/);
    expect(read).not.toHaveBeenCalled();
  });

  it('does not start any reads after a slow verification exceeds the deadline', async () => {
    const { builder, request } = setup();
    const { cases } = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    const read = jest.mocked(summarizeLogs).mockReset();
    jest.useFakeTimers();
    try {
      const verification = new Promise<void>((resolve) => setTimeout(resolve, 21000));
      const pending = groundBatchEvidence(
        cases,
        elasticsearchServiceMock.createElasticsearchClient(),
        loggingSystemMock.createLogger(),
        () => verification
      );
      const rejected = expect(pending).rejects.toThrow(/verification timed out/);
      await jest.advanceTimersByTimeAsync(21000);
      await rejected;
      expect(read).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('aborts slow reads, preserves finished results and skips queued work at the deadline', async () => {
    const { builder, request } = setup();
    const { cases } = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    const batch = ['a', 'b', 'c', 'd'].map((id) => ({
      detection_id: id,
      case: { evidence: [{ ...cases[0].case.evidence[0] }] },
    }));
    const read = jest
      .mocked(summarizeLogs)
      .mockReset()
      .mockResolvedValueOnce({ status: 'empty' })
      .mockImplementation(() => new Promise(() => {}));
    jest.useFakeTimers();
    try {
      const pending = groundBatchEvidence(
        batch,
        elasticsearchServiceMock.createElasticsearchClient(),
        loggingSystemMock.createLogger()
      );
      await jest.advanceTimersByTimeAsync(20000);
      const results = await pending;
      expect(read).toHaveBeenCalledTimes(3);
      expect(read.mock.calls[1][0].abortSignal?.aborted).toBe(true);
      expect(results.get(batch[0].case.evidence[0])).toEqual({ status: 'empty' });
      for (const entry of batch.slice(1))
        expect(results.get(entry.case.evidence[0])).toMatchObject({
          status: 'error',
          reason: expect.stringMatching(/timed out/),
        });
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the other items when one read throws', async () => {
    const { builder, request } = setup();
    const { cases } = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    const batch = ['a', 'b'].map((id) => ({
      detection_id: id,
      case: { evidence: [{ ...cases[0].case.evidence[0] }] },
    }));
    jest
      .mocked(summarizeLogs)
      .mockReset()
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValueOnce({ status: 'empty' });

    const results = await groundBatchEvidence(
      batch,
      elasticsearchServiceMock.createElasticsearchClient(),
      loggingSystemMock.createLogger()
    );

    expect(results.get(batch[0].case.evidence[0])).toEqual({
      status: 'error',
      reason: 'Evidence read failed',
    });
    expect(results.get(batch[1].case.evidence[0])).toEqual({ status: 'empty' });
  });

  it('lets a slow history finish as timed out before the batch deadline', async () => {
    const { builder, request } = setup();
    const { cases } = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    jest
      .mocked(summarizeLogs)
      .mockReset()
      .mockImplementation(
        ({ historyAbortSignal }) =>
          new Promise((resolve) => {
            historyAbortSignal?.addEventListener('abort', () =>
              resolve({ status: 'empty', history: { not_measured: true, reason: 'timed_out' } })
            );
          })
      );
    jest.useFakeTimers();
    try {
      const pending = groundBatchEvidence(
        cases,
        elasticsearchServiceMock.createElasticsearchClient(),
        loggingSystemMock.createLogger()
      );
      await jest.advanceTimersByTimeAsync(15_000);
      expect((await pending).get(cases[0].case.evidence[0])).toMatchObject({
        status: 'empty',
        history: { not_measured: true, reason: 'timed_out' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('limits concurrent summaries and keeps independent results after a failure', async () => {
    const { builder, request } = setup();
    const { cases } = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    let active = 0;
    let peak = 0;
    const read = jest
      .mocked(summarizeLogs)
      .mockReset()
      .mockImplementation(async ({ scope }) => {
        active++;
        peak = Math.max(active, peak);
        await Promise.resolve();
        active--;
        if (scope.origin.type === 'evidence' && scope.origin.detection_id === '0')
          throw new Error('unavailable');
        return { status: 'empty', partial: true };
      });
    const batch = ['0', '1', '2', '3'].map((id) => ({
      detection_id: id,
      case: {
        evidence: [
          { id: 'E1', query: cases[0].case.evidence[0].query.replace('checkout', 'service' + id) },
        ],
      },
    }));
    const summaries = await groundBatchEvidence(
      batch,
      elasticsearchServiceMock.createElasticsearchClient(),
      loggingSystemMock.createLogger()
    );
    expect(read).toHaveBeenCalledTimes(4);
    expect(peak).toBe(2);
    expect(summaries.size).toBe(4);
    expect(summaries.get(batch[0].case.evidence[0])).toMatchObject({ status: 'error' });
    expect(summaries.get(batch[3].case.evidence[0])).toEqual({ status: 'empty', partial: true });
  });

  it.each([{ coverage: 'unavailable' }, { coverage: 'partial', reason: 'no_topology' }])(
    'keeps the evidence when the map is $coverage',
    async (status) => {
      const { builder, request, dependencyMap } = setup();
      dependencyMap.edgesOf.mockResolvedValue({ edges: [], ...status });
      const { cases } = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [detection()],
      });
      expect(cases[0].case.topology).toMatchObject({ ...status, edges: [] });
      expect(cases[0].case.evidence[0].id).toBe('E1');
    }
  );

  it('bounds a large neighborhood and counts omitted edges without another graph read', async () => {
    const edges = Array.from({ length: 100 }, (_, index) => ({
      ...CHECKOUT_CALLS_PAYMENT,
      target: `payment-${index}`,
    }));
    const { builder, request, dependencyMap } = setup({ edges });
    const { cases } = await builder.buildBatch({
      request,
      spaceId: 'default',
      detections: [detection()],
    });
    const { topology } = cases[0].case;
    expect(topology?.omitted_edges).toBeGreaterThan(0);
    expect(topology?.edges).toHaveLength(edges.length - (topology?.omitted_edges ?? 0));
    expect(JSON.stringify(topology).length).toBeLessThanOrEqual(GROUNDING_BOUNDS.max_result_chars);
    expect(dependencyMap.neighborhoodOf).not.toHaveBeenCalled();
  });

  it('refuses a caller without the manage privilege, before anything is read as the account', async () => {
    const { builder, request, asDetectionEngineAccount } = setup({ canManage: false });

    await expect(
      builder.buildBatch({ request, spaceId: 'default', detections: [detection()] })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      builder.neighborhoodOf({
        request,
        spaceId: 'default',
        sourceId: 'source-1',
        service: 'checkout',
        depth: 5,
      })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      builder.viewOf({ request, spaceId: 'default', sourceId: 'source-1' })
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(asDetectionEngineAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['source-1', undefined, { view_name: '$.view-1', cps_enabled: false }],
    ['source-1', true, { view_name: '$.view-1', cps_enabled: true }],
    ['elsewhere', undefined, undefined],
  ])('looks up the view of the source %s with CPS %s', async (sourceId, cpsEnabled, view) => {
    const { builder, request } = setup({ cpsEnabled });

    expect(await builder.viewOf({ request, spaceId: 'default', sourceId })).toEqual(view);
  });

  it('refuses a detection whose rule maps to no knowledge indicator, with the reason', async () => {
    const { builder, request } = setup();

    await expect(
      builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [detection({ rule_uuid: 'unknown-rule' })],
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  describe('buildBatch', () => {
    const checkoutAt = (id: string, changePointAt: string) =>
      detection({ detection_id: id, change_point_at: changePointAt });
    const paymentAt = (id: string, changePointAt: string) =>
      detection({ detection_id: id, rule_uuid: 'rule-2', change_point_at: changePointAt });

    it('builds one case per detection, oldest signal first, whatever order they came in', async () => {
      const { builder, request } = setup();

      const batch = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [
          checkoutAt('late', '2026-11-13T10:09:00.000Z'),
          paymentAt('early', '2026-11-13T10:01:00.000Z'),
          paymentAt('middle', '2026-11-13T10:05:00.000Z'),
        ],
      });

      expect(batch.cases.map(({ detection_id: id }) => id)).toEqual(['early', 'middle', 'late']);
    });

    it('offers a signal no candidate when nothing relates it to an earlier signal', async () => {
      const { builder, request } = setup();

      const batch = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [
          checkoutAt('checkout', '2026-11-13T10:01:00.000Z'),
          paymentAt('payment', '2026-11-13T10:05:00.000Z'),
        ],
      });

      expect(batch.cases.map(({ case: { kind } }) => kind)).toEqual(['new_event', 'new_event']);
    });

    it('shows direct callers and shared targets but not unrelated edges from scoring', async () => {
      const { builder, request } = setup({
        edges: [
          { ...CHECKOUT_CALLS_PAYMENT, target: 'ledger' },
          { ...CHECKOUT_CALLS_PAYMENT, source: 'payment', target: 'ledger' },
          { ...CHECKOUT_CALLS_PAYMENT, source: 'frontend' },
          { ...CHECKOUT_CALLS_PAYMENT, target: 'cart' },
        ],
      });
      const { cases } = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [
          checkoutAt('checkout', '2026-11-13T10:01:00.000Z'),
          paymentAt('payment', '2026-11-13T10:05:00.000Z'),
        ],
      });
      expect(cases[1].case.topology).toEqual({
        roots: ['payment'],
        coverage: 'complete',
        omitted_edges: 0,
        edges: [
          { from: 'payment', to: 'ledger', kind: 'ki' },
          { from: 'frontend', to: 'payment', kind: 'ki' },
          { from: 'checkout', to: 'ledger', kind: 'ki' },
        ],
      });
    });

    describe('a path of services that depend on each other', () => {
      const AT = '2026-11-13T10:01:00.000Z';
      const PATH = [
        { ...CHECKOUT_CALLS_PAYMENT, target: 'orders' },
        { ...CHECKOUT_CALLS_PAYMENT, source: 'orders' },
      ];
      const ordersAt = (id: string, changePointAt: string) =>
        detection({ detection_id: id, rule_uuid: 'rule-3', change_point_at: changePointAt });

      // Ids break the tie of one minute, so each row is another order of the same three failures.
      it.each([
        ['1', '2', '3'],
        ['1', '3', '2'],
        ['2', '1', '3'],
        ['2', '3', '1'],
        ['3', '1', '2'],
        ['3', '2', '1'],
      ])(
        'offers every later signal a join when all fail, with checkout %s, orders %s, payment %s',
        async (checkout, orders, payment) => {
          const { builder, request } = setup({ edges: PATH });

          const { cases } = await builder.buildBatch({
            request,
            spaceId: 'default',
            detections: [checkoutAt(checkout, AT), ordersAt(orders, AT), paymentAt(payment, AT)],
          });

          expect(cases.map(({ case: { kind } }) => kind)).toEqual(['new_event', 'join', 'join']);
        }
      );

      it('names the failing service between the two', async () => {
        const { builder, request } = setup({ edges: PATH });

        const { cases } = await builder.buildBatch({
          request,
          spaceId: 'default',
          detections: [checkoutAt('1', AT), paymentAt('2', AT), ordersAt('3', AT)],
        });

        expect(cases[1].case.candidates).toEqual([
          expect.objectContaining({
            relation: 'linked_signals',
            via: 'orders',
            event: expect.objectContaining({ id: '1' }),
          }),
        ]);
      });

      it('keeps offering the path when the only direct candidate is a weak one', async () => {
        const { builder, request } = setup({
          edges: [
            ...PATH,
            { ...CHECKOUT_CALLS_PAYMENT, source: 'payment', target: 'ledger' },
            { ...CHECKOUT_CALLS_PAYMENT, source: 'cart', target: 'ledger' },
          ],
        });

        const { cases } = await builder.buildBatch({
          request,
          spaceId: 'default',
          detections: [
            checkoutAt('1', AT),
            detection({ detection_id: '2', rule_uuid: 'rule-4', change_point_at: AT }),
            paymentAt('3', AT),
            ordersAt('4', AT),
          ],
        });

        expect(cases[2].case.candidates).toEqual([
          expect.objectContaining({
            relation: 'shared_dependency',
            event: expect.objectContaining({ id: '2' }),
          }),
          expect.objectContaining({
            relation: 'linked_signals',
            event: expect.objectContaining({ id: '1' }),
          }),
        ]);
      });

      it('fills only the free places, without repeating a direct candidate, and counts the rest', async () => {
        const { builder, request } = setup({
          edges: [
            ...PATH,
            { ...CHECKOUT_CALLS_PAYMENT, source: 'cart', target: 'orders' },
            { ...CHECKOUT_CALLS_PAYMENT, source: 'payment', target: 'ledger' },
            { ...CHECKOUT_CALLS_PAYMENT, source: 'cart', target: 'ledger' },
          ],
        });

        const { cases } = await builder.buildBatch({
          request,
          spaceId: 'default',
          detections: [
            detection({ detection_id: '1', rule_uuid: 'rule-4', change_point_at: AT }),
            checkoutAt('2', AT),
            checkoutAt('3', AT),
            checkoutAt('4', AT),
            paymentAt('5', AT),
            ordersAt('6', AT),
          ],
        });

        const { candidates = [], omitted_candidates: omitted } = cases[4].case;
        expect(candidates.map(({ relation }) => relation)).toEqual([
          'shared_dependency',
          'linked_signals',
          'linked_signals',
        ]);
        expect(new Set(candidates.map(({ event }) => event.id)).size).toBe(3);
        expect(omitted).toBe(1);
      });

      const CHECKOUT_CALLS_LEDGER = { ...CHECKOUT_CALLS_PAYMENT, target: 'ledger' };

      it.each([
        {
          linkedSignal: 'is no direct candidate',
          checkoutEdges: [],
          cartIds: ['1', '2', '3'],
          checkoutId: '4',
          expectedOmitted: 1,
        },
        {
          linkedSignal: 'is also a weak candidate the shortlist cut',
          checkoutEdges: [CHECKOUT_CALLS_LEDGER],
          cartIds: ['1', '2', '3'],
          checkoutId: '4',
          expectedOmitted: 1,
        },
        {
          linkedSignal: 'is also the last direct candidate shown',
          checkoutEdges: [CHECKOUT_CALLS_LEDGER],
          cartIds: ['1', '2'],
          checkoutId: '3',
          expectedOmitted: 0,
        },
      ])('keeps one place for a linked signal that $linkedSignal', async (row) => {
        const { checkoutEdges, cartIds, checkoutId, expectedOmitted } = row;
        const { builder, request } = setup({
          edges: [
            ...PATH,
            ...checkoutEdges,
            { ...CHECKOUT_CALLS_PAYMENT, source: 'payment', target: 'ledger' },
            { ...CHECKOUT_CALLS_PAYMENT, source: 'cart', target: 'ledger' },
          ],
        });
        const cartAt = (id: string) =>
          detection({ detection_id: id, rule_uuid: 'rule-4', change_point_at: AT });

        const { cases } = await builder.buildBatch({
          request,
          spaceId: 'default',
          detections: [
            ...cartIds.map(cartAt),
            checkoutAt(checkoutId, AT),
            paymentAt('5', AT),
            ordersAt('6', AT),
          ],
        });

        const payment = cases.find(({ detection_id: id }) => id === '5');
        const { candidates = [], omitted_candidates: omitted = 0 } = payment?.case ?? {};
        expect(candidates.map(({ relation }) => relation)).toEqual([
          'shared_dependency',
          'shared_dependency',
          'linked_signals',
        ]);
        expect(candidates[2].event.id).toBe(checkoutId);
        expect(omitted).toBe(expectedOmitted);
      });

      it('does not chain through a shared dependency', async () => {
        const { builder, request } = setup({
          edges: [
            { ...CHECKOUT_CALLS_PAYMENT, target: 'ledger' },
            { ...CHECKOUT_CALLS_PAYMENT, source: 'orders', target: 'ledger' },
            { ...CHECKOUT_CALLS_PAYMENT, source: 'orders' },
          ],
        });

        const { cases } = await builder.buildBatch({
          request,
          spaceId: 'default',
          detections: [checkoutAt('1', AT), paymentAt('2', AT), ordersAt('3', AT)],
        });

        expect(cases[1].case.kind).toBe('new_event');
      });

      it('offers nothing when the service between them has no signal', async () => {
        const { builder, request } = setup({ edges: PATH });

        const { cases } = await builder.buildBatch({
          request,
          spaceId: 'default',
          detections: [checkoutAt('1', AT), paymentAt('2', AT)],
        });

        expect(cases.map(({ case: { kind } }) => kind)).toEqual(['new_event', 'new_event']);
      });
    });

    it('turns an earlier signal the join scoring relates into a candidate event, by detection id', async () => {
      const { builder, request } = setup({ edges: [CHECKOUT_CALLS_PAYMENT] });

      const batch = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [
          paymentAt('payment', '2026-11-13T10:05:00.000Z'),
          checkoutAt('checkout', '2026-11-13T10:01:00.000Z'),
        ],
      });

      const [first, second] = batch.cases;
      expect(first.detection_id).toBe('checkout');
      expect(first.case.kind).toBe('new_event');
      expect(second.case.kind).toBe('join');
      expect(second.case.candidates).toEqual([
        expect.objectContaining({
          relation: 'ki_edge',
          event: expect.objectContaining({
            id: 'checkout',
            title: 'Checkout errors',
            status: 'open',
            members: [expect.objectContaining({ title: 'Checkout errors', evidence_id: 'E2' })],
          }),
        }),
      ]);
      expect(second.case.evidence.map(({ id }) => id)).toEqual(['E1', 'E2']);
      // The join case's E2 is the checkout case's E1 query, so it points at it.
      expect(second.case.evidence[1].same_as).toEqual({
        detection_id: 'checkout',
        evidence_id: 'E1',
      });
      expect(first.case.evidence[0]).not.toHaveProperty('same_as');

      const read = jest.mocked(summarizeLogs).mockReset().mockResolvedValue({ status: 'empty' });
      const summaries = await builder.groundBatch(request, 'default', batch);
      expect(read).toHaveBeenCalledTimes(2);
      expect(summaries.has(second.case.evidence[1])).toBe(false);

      // A member whose original isn't in the batch needs its own read.
      const member = { id: 'E2', query: first.case.evidence[0].query };
      const standalone = await groundBatchEvidence(
        [
          {
            ...second,
            case: {
              ...second.case,
              evidence: [second.case.evidence[0], member, { id: 'E3', query: member.query }],
            },
          },
        ],
        elasticsearchServiceMock.createElasticsearchClient(),
        loggingSystemMock.createLogger()
      );
      expect(standalone.size).toBe(2);
      expect(standalone.has(member)).toBe(true);
    });

    it('builds the cases that map and lists the others with why, when only some map', async () => {
      const { builder, request } = setup();

      const batch = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [
          checkoutAt('mapped', '2026-11-13T10:01:00.000Z'),
          detection({ detection_id: 'unknown', rule_uuid: 'unknown-rule' }),
        ],
      });

      expect(batch.cases.map(({ detection_id: id }) => id)).toEqual(['mapped']);
      expect(batch.unmapped).toEqual([{ detection_id: 'unknown', reason: 'rule_not_found' }]);
    });

    it('keeps each case on its own signal when the unmapped detection comes first', async () => {
      const { builder, request } = setup();

      const batch = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [
          detection({ detection_id: 'unknown', rule_uuid: 'unknown-rule' }),
          checkoutAt('checkout', '2026-11-13T10:01:00.000Z'),
          paymentAt('payment', '2026-11-13T10:05:00.000Z'),
        ],
      });

      expect(
        batch.cases.map(({ detection_id: id, case: { signal } }) => [id, signal.title])
      ).toEqual([
        ['checkout', 'Checkout errors'],
        ['payment', 'Payment errors'],
      ]);
      expect(batch.unmapped).toEqual([{ detection_id: 'unknown', reason: 'rule_not_found' }]);
    });

    it('leaves `unmapped` out when every detection maps', async () => {
      const { builder, request } = setup();

      const batch = await builder.buildBatch({
        request,
        spaceId: 'default',
        detections: [checkoutAt('mapped', '2026-11-13T10:01:00.000Z')],
      });

      expect(batch).not.toHaveProperty('unmapped');
    });

    it.each([
      ['no detection', []],
      [
        `more than ${TRIAGER_BATCH_MAX} detections`,
        Array.from({ length: TRIAGER_BATCH_MAX + 1 }, (_, index) =>
          detection({ detection_id: `detection-${index}` })
        ),
      ],
      ['a detection twice', [detection(), detection()]],
    ])('refuses %s before it reads anything', async (_name, detections) => {
      const { builder, request, asDetectionEngineAccount } = setup();

      await expect(
        builder.buildBatch({ request, spaceId: 'default', detections })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(asDetectionEngineAccount).not.toHaveBeenCalled();
    });
  });
});
