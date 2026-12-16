/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { runPackageReport } from '../../services/watches/hunt/packaging/run_package_report';
import { getPackageReportStepDefinition } from './package_report_step';

jest.mock('../../services/watches/hunt/packaging/run_package_report', () => ({
  ...jest.requireActual('../../services/watches/hunt/packaging/run_package_report'),
  runPackageReport: jest.fn(),
}));

const runPackageReportMock = runPackageReport as jest.Mock;

/** A behavior as the hunt child emits it: a query that matched rows nothing ties to the report. */
const match = {
  technique_id: 'T1078.004',
  technique_name: 'Cloud Accounts',
  title: 'Hunt: T1078.004 Cloud Accounts',
  evidence_quote: 'Console logins from a new country.',
  confidence: 0.8,
  severity: 'high',
  validated_esql: 'FROM logs-aws.cloudtrail-* | LIMIT 100',
  execution: {
    executed: true,
    row_count: 100,
    hit: false,
    inconclusive_reason: 'unlinked_to_report',
    row_limit_reached: true,
  },
};

/** The behaviors `runPackageReport` received from one step run. */
const behaviorsPackagingReceives = async (behaviors: unknown[]): Promise<unknown> => {
  runPackageReportMock.mockResolvedValue({ status: 'run_incomplete', reason: 'stub' });
  const definition = getPackageReportStepDefinition({
    getActionsService: () => ({ list: jest.fn() }) as never,
    getConversations: () =>
      ({
        getScopedClient: async () => ({ get: async () => ({ attachments: [] }) }),
      }) as never,
    getHuntServices: () =>
      ({
        getProposalsService: () => ({}),
        getProposalPrivileges: () => ({ canManage: async () => true }),
      }) as never,
    isContextEngineEnabled: async () => false,
  });
  await definition.handler({
    input: {
      spaceId: 'default',
      reportId: 'rpt-1',
      investigationConversationId: 'conv-1',
      runId: 'run-1',
      huntStatus: 'retired_incomplete',
      hasConfirmedHit: false,
      behaviors,
    },
    contextManager: {
      getContext: () => ({ workflow: { spaceId: 'default' } }),
      getFakeRequest: () => ({}),
      getScopedEsClient: () => ({}),
    },
  } as never);
  return runPackageReportMock.mock.lastCall?.[0]?.coordinator?.behaviors;
};

describe('package_report step behaviors', () => {
  beforeEach(() => {
    runPackageReportMock.mockReset();
  });

  it('hands packaging a match with its technique, title, row count, inconclusive reason and row limit', async () => {
    expect(await behaviorsPackagingReceives([match])).toEqual([match]);
  });

  it('hands packaging a match under the row limit without the flag', async () => {
    const { row_limit_reached: _rowLimitReached, ...underLimit } = match.execution;
    const belowLimit = { ...match, execution: { ...underLimit, row_count: 12 } };

    expect(await behaviorsPackagingReceives([belowLimit])).toEqual([belowLimit]);
  });

  it('hands packaging every one of the 20 behaviors the hunt child can emit', async () => {
    const behaviors = Array.from({ length: 20 }, (_, index) => ({
      ...match,
      technique_id: `T${1000 + index}`,
    }));

    expect(
      ((await behaviorsPackagingReceives(behaviors)) as Array<{ technique_id: string }>).map(
        ({ technique_id: techniqueId }) => techniqueId
      )
    ).toEqual(behaviors.map(({ technique_id: techniqueId }) => techniqueId));
  });
});
