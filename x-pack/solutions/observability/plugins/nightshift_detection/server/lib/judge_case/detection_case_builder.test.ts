/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { Feature, QueryLink } from '@kbn/significant-events-schema';
import type { DependencyEdge } from '../../../common/dependency_map';
import type { CaseDetection } from '../../../common/detection_case';
import { TRIAGER_BATCH_MAX } from '../../../common/detection_triager_answer';
import { DependencyMap } from '../dependency_map/tokens';
import type { AccountScope } from '../engine/account_scope';
import { KnowledgeIndicators, Sources } from '../engine/tokens';
import type { DetectionAccountService } from '../service_account/detection_account';
import { DetectionCaseBuilder } from './detection_case_builder';
import type { EvidenceResult } from './evidence_types';
import { runEvidence } from './run_evidence';

jest.mock('./run_evidence');

const runEvidenceMock = jest.mocked(runEvidence);

const FOUND: EvidenceResult = {
  result: 'found',
  rows: [{ message: 'boom' }],
  rows_read: 1,
  rows_truncated: false,
  cells_truncated: false,
};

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
  const core = coreMock.createStart();
  const request = httpServerMock.createKibanaRequest();
  const asDetectionEngineAccount = jest.fn(({ fn }) => fn(request));
  const account = {
    canManageNightshift: jest.fn().mockResolvedValue(canManage),
    assertServiceAccountActsForSpace: jest.fn().mockResolvedValue(undefined),
    asDetectionEngineAccount,
  } as unknown as DetectionAccountService;
  const knowledge = {
    listQueries: jest.fn().mockResolvedValue([KNOWLEDGE_INDICATOR, PAYMENT_KNOWLEDGE_INDICATOR]),
    listFeatures: jest.fn().mockResolvedValue([CHECKOUT_SERVICE, PAYMENT_SERVICE]),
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
  const builder = new DetectionCaseBuilder(
    account,
    accountScope,
    core.elasticsearch,
    cpsEnabled === undefined
      ? undefined
      : ({ getCpsEnabled: () => cpsEnabled } as unknown as CPSServerSetup),
    loggingSystemMock.createLogger()
  );
  const callerClient = core.elasticsearch.client.asScoped(request).asCurrentUser;
  return { builder, request, callerClient, asDetectionEngineAccount };
};

describe('DetectionCaseBuilder', () => {
  beforeEach(() => {
    runEvidenceMock.mockReset();
    runEvidenceMock.mockResolvedValue(FOUND);
  });

  it("builds the detection's case with the rows of its found evidence, queried as the caller", async () => {
    const { builder, request, callerClient } = setup();

    const {
      cases: [data],
    } = await builder.buildBatch({ request, spaceId: 'default', detections: [detection()] });

    expect(data).toMatchObject({ source_id: 'source-1', detection_id: 'detection-1' });
    expect(data.case.kind).toBe('new_event');
    expect(data.rows.E1).toEqual([{ message: 'boom' }]);
    expect(runEvidenceMock).toHaveBeenCalledWith(
      expect.objectContaining({ esClient: callerClient })
    );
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
    expect(runEvidenceMock).not.toHaveBeenCalled();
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
    expect(runEvidenceMock).not.toHaveBeenCalled();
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
      expect(second.rows.E2).toEqual([{ message: 'boom' }]);
      // The join case's E2 is the checkout case's E1 query, read once for the batch.
      expect(runEvidenceMock).toHaveBeenCalledTimes(2);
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
      expect(runEvidenceMock).not.toHaveBeenCalled();
    });
  });
});
