/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { runAiAgentSessionJob } from './run_session_job';
import { readOwnProcessEvents } from './read_process_events';
import {
  readActiveHosts,
  readDescendantStarts,
  readEndTimes,
  readHostNames,
  readInstalls,
  readSideEffects,
} from './read_session_inputs';

jest.mock('./read_process_events');
jest.mock('./read_session_inputs');
jest.mock('../../../../../common/entity_analytics/ai_security/sessions/compute_sessions', () => ({
  computeLaunchSessions: jest.fn().mockReturnValue([]),
  computeGroupSessions: jest.fn().mockReturnValue([]),
}));
jest.mock('./readers/registry', () => ({ SOURCE_READERS: [] }));
jest.mock('./session_index', () => ({
  ensureSessionIndex: jest.fn().mockResolvedValue(false),
  pruneSessions: jest.fn().mockResolvedValue(undefined),
  readStoredSessionHosts: jest.fn().mockResolvedValue([]),
  writeSessions: jest.fn().mockResolvedValue({ written: 0, failed: 0 }),
}));

const installs = ['ec2-user', 'root'].map((userName) => ({
  entityId: `ai_agent:claude_code@h1@${userName}`,
  agentName: 'claude_code',
  hostId: 'h1',
  userName,
}));

const ownEvent = (entityId: string) => ({
  '@timestamp': new Date().toISOString(),
  'event.action': ['exec'],
  'process.entity_id': entityId,
  'process.ai_agent.name': 'claude_code',
  'host.id': 'h1',
});

const run = (dryRun: boolean) =>
  runAiAgentSessionJob({
    esClient: elasticsearchServiceMock.createElasticsearchClient(),
    namespace: 'default',
    logger: loggingSystemMock.createLogger(),
    signal: new AbortController().signal,
    dryRun,
  });

describe('runAiAgentSessionJob reads for each install', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (readActiveHosts as jest.Mock).mockResolvedValue([{ agentName: 'claude_code', hostId: 'h1' }]);
    (readInstalls as jest.Mock).mockResolvedValue(installs);
    (readOwnProcessEvents as jest.Mock).mockResolvedValue({
      eventsByAgent: new Map(
        installs.map(({ entityId }) => [entityId, [ownEvent(`${entityId}-launch`)]])
      ),
      failedAgents: 0,
    });
    (readHostNames as jest.Mock).mockResolvedValue(new Map());
    (readEndTimes as jest.Mock).mockResolvedValue(new Map());
    (readDescendantStarts as jest.Mock).mockResolvedValue([]);
    (readSideEffects as jest.Mock).mockResolvedValue(new Map());
  });

  it('on a dry run reads end times once and descendants once, and not the reach', async () => {
    await run(true);
    expect(readEndTimes).toHaveBeenCalledTimes(installs.length);
    expect(readDescendantStarts).toHaveBeenCalledTimes(installs.length);
    expect(readSideEffects).not.toHaveBeenCalled();
  });

  it('on a run that writes reads end times and descendants once, and the reach once', async () => {
    await run(false);
    expect(readEndTimes).toHaveBeenCalledTimes(installs.length);
    expect(readDescendantStarts).toHaveBeenCalledTimes(installs.length);
    expect(readSideEffects).toHaveBeenCalledTimes(installs.length);
  });

  it('reads each install with its own arguments', async () => {
    await run(true);
    const readInstallsOf = (mock: jest.Mock) =>
      mock.mock.calls.map(([, , install]) => install.entityId).sort();
    const expected = installs.map(({ entityId }) => entityId).sort();
    expect(readInstallsOf(readEndTimes as jest.Mock)).toEqual(expected);
    expect(readInstallsOf(readDescendantStarts as jest.Mock)).toEqual(expected);
  });
});
