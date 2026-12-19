/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { appendFileSync, writeFile } from '@kbn/fs';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { startRunRecord } from './run_record';

jest.mock('@kbn/fs');

const jsonAfter = (message: string, prefix: string) => JSON.parse(message.slice(prefix.length));

describe('startRunRecord', () => {
  it('logs the record at debug, a line per crown jewel, and writes no file', async () => {
    const logger = loggingSystemMock.createLogger();
    const record = startRunRecord({
      runId: 'run-1',
      namespace: 'default',
      settings: { requestsInFlight: 4 },
      toFile: false,
      logger,
    });

    record.endPhase('crownJewels');
    record.hop({ hop: 1, frontierSize: 2, edgesRead: 3 });
    record.seedComputed({
      seedId: 'jewel-a',
      reachSeconds: 0.1,
      dominatorsSeconds: 0.2,
      chokePointsSeconds: 0.3,
      nodeReachSeconds: 0.4,
    });
    record.endWalk();
    record.endPhase('compute');
    record.endPhase('writeBack');
    const path = await record.finish({ outcome: 'completed', entitiesReached: 2 }, [
      {
        seedId: 'jewel-a',
        edgesRead: 3,
        reachedByHops: [2],
        chokePoints: { countedReaching: 2, dominatingLinks: 0, links: [], nodes: [] },
      },
    ]);

    expect(path).toBeUndefined();
    expect(appendFileSync).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    const [hop, summary, crownJewel] = logger.debug.mock.calls.map(([message]) => String(message));
    expect(jsonAfter(hop, 'Blast radius run run-1 hop: ')).toMatchObject({
      hop: 1,
      frontierSize: 2,
      relationshipsRead: 3,
    });
    expect(jsonAfter(summary, 'Blast radius run run-1 record: ')).toMatchObject({
      runId: 'run-1',
      outcome: 'completed',
      entitiesReached: 2,
      phases: [
        { name: 'crownJewels' },
        { name: 'walk' },
        { name: 'compute' },
        { name: 'writeBack' },
      ],
      compute: { longest: { seedId: 'jewel-a', seconds: 1 } },
    });
    expect(jsonAfter(crownJewel, 'Blast radius run run-1 crown jewel: ')).toEqual({
      id: 'jewel-a',
      relationshipsRead: 3,
      reachedByHops: [2],
      topChokeNodes: [],
      topChokeLinks: [],
      compute: {
        reachSeconds: 0.1,
        dominatorsSeconds: 0.2,
        chokePointsSeconds: 0.3,
        nodeReachSeconds: 0.4,
      },
    });
  });
});
