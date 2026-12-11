/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { eventLoggerMock } from '@kbn/event-log-plugin/server/mocks';
import { startRunEvents } from './run_events';

const START = Date.parse('2026-12-09T12:00:00.000Z');
const at = (seconds: number): number => START + seconds * 1000;

describe('startRunEvents', () => {
  afterEach(() => jest.restoreAllMocks());

  it('times each phase from where the last one ended, and the run from its start', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(at(0));
    const eventLogger = eventLoggerMock.create();
    const logger = loggingSystemMock.createLogger();
    const events = startRunEvents({
      eventLogger,
      logger,
      runId: 'run-1',
      namespace: 'space-a',
    });

    now.mockReturnValue(at(1));
    events.endPhase('crown-jewels', { crownJewels: 50 });
    // The walk ends at its last hop, before the walk returns.
    now.mockReturnValue(at(40));
    events.endPhase('walk', { hops: 16, relationshipsRead: 2_258_621 }, at(23));
    events.endPhase('choke-points', { entitiesReached: 924_058 });
    events.endRun({ outcome: 'completed', entitiesWritten: 924_058 });

    const logged = eventLogger.logEvent.mock.calls.map(([event]) => event);
    expect(
      logged.map((event) => [event?.event?.action, event?.event?.start, event?.event?.end])
    ).toEqual([
      ['crown-jewels', new Date(at(0)).toISOString(), new Date(at(1)).toISOString()],
      ['walk', new Date(at(1)).toISOString(), new Date(at(23)).toISOString()],
      ['choke-points', new Date(at(23)).toISOString(), new Date(at(40)).toISOString()],
      ['run', new Date(at(0)).toISOString(), new Date(at(40)).toISOString()],
    ]);
    expect(logged[1]).toMatchObject({
      message: 'Blast radius run run-1 walk took 22 s {"hops":16,"relationshipsRead":2258621}',
      event: { duration: '22000000000', outcome: 'success' },
      kibana: { space_ids: ['space-a'], task: { execution: { uuid: 'run-1' } } },
    });
    expect(logger.info).toHaveBeenCalledTimes(3);
  });

  it('marks a failed run as a failure with the error as its reason', () => {
    const eventLogger = eventLoggerMock.create();
    const events = startRunEvents({
      eventLogger,
      logger: loggingSystemMock.createLogger(),
      runId: 'run-2',
      namespace: 'space-a',
    });

    events.endRun({ outcome: 'failed' }, 'circuit_breaking_exception');

    expect(eventLogger.logEvent.mock.calls[0][0]).toMatchObject({
      event: {
        action: 'run',
        outcome: 'failure',
        reason: 'circuit_breaking_exception',
      },
      message: 'Blast radius run run-2 ended: {"outcome":"failed"}',
    });
  });
});
