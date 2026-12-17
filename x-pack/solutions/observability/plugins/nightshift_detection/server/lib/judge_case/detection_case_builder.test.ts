/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import type { Feature, QueryLink } from '@kbn/significant-events-schema';
import type { CaseDetection } from '../../../common/detection_case';
import type { AccountScope } from '../engine/account_scope';
import { KnowledgeIndicators } from '../engine/tokens';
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

const setup = ({ canManage = true }: { canManage?: boolean } = {}) => {
  const core = coreMock.createStart();
  const request = httpServerMock.createKibanaRequest();
  const asDetectionEngineAccount = jest.fn(({ fn }) => fn(request));
  const account = {
    canManageNightshift: jest.fn().mockResolvedValue(canManage),
    assertServiceAccountActsForSpace: jest.fn().mockResolvedValue(undefined),
    asDetectionEngineAccount,
  } as unknown as DetectionAccountService;
  const knowledge = {
    listQueries: jest.fn().mockResolvedValue([KNOWLEDGE_INDICATOR]),
    listFeatures: jest.fn().mockResolvedValue([CHECKOUT_SERVICE]),
  };
  const accountScope = {
    run: jest.fn(({ fn }) =>
      fn({ get: (token: unknown) => (token === KnowledgeIndicators ? knowledge : undefined) })
    ),
  } as unknown as AccountScope;
  const builder = new DetectionCaseBuilder(account, accountScope, core.elasticsearch, undefined);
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

    const data = await builder.build({ request, spaceId: 'default', detection: detection() });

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
      builder.build({ request, spaceId: 'default', detection: detection() })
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
    expect(asDetectionEngineAccount).not.toHaveBeenCalled();
    expect(runEvidenceMock).not.toHaveBeenCalled();
  });

  it('refuses a detection whose rule maps to no knowledge indicator, with the reason', async () => {
    const { builder, request } = setup();

    await expect(
      builder.build({
        request,
        spaceId: 'default',
        detection: detection({ rule_uuid: 'unknown-rule' }),
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(runEvidenceMock).not.toHaveBeenCalled();
  });
});
