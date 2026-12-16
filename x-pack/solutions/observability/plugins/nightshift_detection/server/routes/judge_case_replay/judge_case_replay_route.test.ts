/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { CoreStart } from '@kbn/core/server';
import { DETECTION_SIGNAL_SOURCE } from '../../../common/constants';
import type { TriageReplay } from '../../../common/triage_replay';
import type { CaseRunRegistry } from '../../agents/detection_triager/case_run_registry';
import { createDetectionTriagerRunner } from '../../agents/detection_triager/detection_triager_runner';
import type { DetectionTriagerRunner } from '../../agents/detection_triager/detection_triager_runner';
import type { QueryLink } from '@kbn/significant-events-schema';
import type { AccountScope } from '../../lib/engine/account_scope';
import { KnowledgeIndicators } from '../../lib/engine/tokens';
import type { DetectionAccountService } from '../../lib/service_account/detection_account';
import { replayStubRunner } from '../../lib/triage/replay_stub_runner';
import { replayTriage } from '../../lib/triage/replay_triage';
import type { EngineRouteContext } from '../engine_route_context';
import { JudgeCaseReplayRoute } from './judge_case_replay_route';

jest.mock('../../lib/triage/replay_triage');
jest.mock('../../agents/detection_triager/detection_triager_runner', () => ({
  ...jest.requireActual('../../agents/detection_triager/detection_triager_runner'),
  createDetectionTriagerRunner: jest.fn(),
}));

const SIGNAL = {
  scheduled_timestamp: '2026-11-13T10:00:00.000Z',
  group_hash: 'abc',
  status: 'breached',
  source: DETECTION_SIGNAL_SOURCE,
  type: 'signal',
  space_id: 'default',
  data: {
    strategy: 'known_failures',
    strategy_version: 1,
    fingerprint: 'checkout',
    entity: { type: 'service', name: 'checkout' },
    bucket_start: 1_000,
    bucket_end: 61_000,
    value: 4.2,
    unit: 'count',
    title: 'Checkout errors',
    description: 'More errors than usual',
    importance: 60,
    evidence_esql: 'FROM logs-*',
    role: 'primary',
    compare_with_normal: false,
    details: {},
  },
};

const REPLAY = { runner: 'stub', events: [], counts: { signals: 1 } } as unknown as TriageReplay;

/** The rule-backed query KI behind `DETECTION`'s rule. */
const KNOWLEDGE_INDICATOR = {
  source_id: 'source-1',
  rule_backed: true,
  rule_id: 'rule-1',
  query: {
    id: 'checkout-errors',
    title: 'Checkout errors',
    description: 'Checkout logged an error',
    type: 'match',
    severity_score: 85,
    esql: { query: 'FROM $.nightshift.sources.default.checkout | WHERE log.level == "error"' },
  },
} as unknown as QueryLink;

const DETECTION = {
  '@timestamp': '2026-11-13T10:05:00.000Z',
  detection_id: 'detection-1',
  rule_uuid: 'rule-1',
  rule_name: 'Checkout errors',
  source_id: 'source-1',
  change_point_type: 'spike',
  p_value: 0.001,
  change_point_at: '2026-11-13T10:00:00.000Z',
};

const createRoute = (body: object) => {
  const response = httpServerMock.createResponseFactory();
  const execution = {} as AgentBuilderPluginStart['execution'];
  const knowledge = {
    listQueries: jest.fn(async () => [KNOWLEDGE_INDICATOR]),
    listFeatures: jest.fn(async () => []),
  };
  const route = new JudgeCaseReplayRoute(
    {
      response,
      availability: { isAvailable: async () => true },
      getSpaceId: () => 'default',
    } as unknown as EngineRouteContext,
    httpServerMock.createKibanaRequest({ body }),
    {
      assertServiceAccountActsForSpace: async () => {},
      asDetectionEngineAccount: async ({ fn }: { fn: (request: object) => unknown }) => fn({}),
    } as unknown as DetectionAccountService,
    {
      run: async ({ fn }: { fn: (scope: object) => unknown }) =>
        fn({
          get: (token: unknown) =>
            token === KnowledgeIndicators
              ? knowledge
              : { edgesOf: jest.fn(), neighborhoodOf: jest.fn() },
        }),
    } as unknown as AccountScope,
    {
      client: { asScoped: () => ({ asCurrentUser: {} }) },
    } as unknown as CoreStart['elasticsearch'],
    { execution } as AgentBuilderPluginStart,
    {} as CaseRunRegistry,
    loggingSystemMock.createLogger(),
    undefined
  );
  return { route, response, execution, knowledge };
};

describe('JudgeCaseReplayRoute with a triage body', () => {
  beforeEach(() => {
    jest.mocked(replayTriage).mockReset().mockResolvedValue(REPLAY);
    jest.mocked(createDetectionTriagerRunner).mockReset();
  });

  it('refuses a signal that is not a detection signal, before anything runs', async () => {
    const { route, response } = createRoute({
      triage: { signals: [{ ...SIGNAL, data: { ...SIGNAL.data, evidence_esql: undefined } }] },
    });

    await route.handle();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: expect.stringContaining('not a detection signal') },
    });
    expect(replayTriage).not.toHaveBeenCalled();
  });

  it('replays the body with the stub when it names no connector, and answers the replay', async () => {
    const { route, response } = createRoute({ triage: { signals: [SIGNAL] } });

    await route.handle();

    expect(createDetectionTriagerRunner).not.toHaveBeenCalled();
    expect(replayTriage).toHaveBeenCalledWith(
      expect.objectContaining({
        runner: replayStubRunner,
        runnerKind: 'stub',
        signals: [expect.objectContaining({ group_hash: 'abc' })],
      })
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { triage: REPLAY } });
  });

  it('runs the triager on the connector the body names, as the calling user, and passes the switch on', async () => {
    const runner: DetectionTriagerRunner = jest.fn();
    jest.mocked(createDetectionTriagerRunner).mockReturnValue(runner);
    const { route, execution } = createRoute({
      triage: { connector_id: 'connector-1', deterministic_accept: true, signals: [SIGNAL] },
    });

    await route.handle();

    expect(createDetectionTriagerRunner).toHaveBeenCalledWith(
      expect.objectContaining({ connectorId: 'connector-1', execution })
    );
    expect(replayTriage).toHaveBeenCalledWith(
      expect.objectContaining({ runner, runnerKind: 'triager', deterministicAccept: true })
    );
  });

  it.each([
    ['neither', {}],
    ['both', { signals: [SIGNAL], detections: [DETECTION] }],
  ])('refuses a body with %s of signals and detections', async (_, triage) => {
    const { route, response } = createRoute({ triage });

    await route.handle();

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: { message: expect.stringContaining('exactly one of') },
    });
    expect(replayTriage).not.toHaveBeenCalled();
  });

  it('maps detections to signals with their sources queries, and answers the ones it could not map', async () => {
    const orphan = { ...DETECTION, detection_id: 'detection-2', rule_uuid: 'rule-gone' };
    const { route, response, knowledge } = createRoute({
      triage: { detections: [DETECTION, orphan] },
    });

    await route.handle();

    expect(knowledge.listQueries).toHaveBeenCalledWith({ sourceIds: ['source-1'] });
    expect(replayTriage).toHaveBeenCalledWith(
      expect.objectContaining({
        signals: [
          expect.objectContaining({
            data: expect.objectContaining({
              rule_id: 'rule-1',
              details: expect.objectContaining({ detection_id: 'detection-1' }),
            }),
          }),
        ],
      })
    );
    expect(response.ok).toHaveBeenCalledWith({
      body: {
        unmapped_detections: [
          { detection_id: 'detection-2', rule_uuid: 'rule-gone', reason: 'rule_not_found' },
        ],
        triage: REPLAY,
      },
    });
  });
});
