/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { writeHuntEvidence } from './write_hunt_evidence';

describe('writeHuntEvidence on a finished run that confirmed nothing', () => {
  const logger = loggingSystemMock.createLogger();

  // The read-back of a report whose earlier run recorded a hit while coverage was still pending.
  const makeEsClient = () => ({
    update: jest.fn().mockResolvedValue({
      result: 'updated',
      get: {
        _source: {
          evidence: [{ space_id: 'default', coverage_pending: true, last_hunt_status: 'hit' }],
        },
      },
    }),
  });

  it.each(['incomplete_retryable', 'incomplete_final'] as const)(
    'says the report keeps the hit an earlier run recorded when the run was %s',
    async (completeness) => {
      const result = await writeHuntEvidence(
        makeEsClient() as never,
        {
          spaceId: 'default',
          reportId: 'report-1',
          runId: 'run-2',
          hasConfirmedHit: false,
          completeness,
          totalHits: 0,
          searchedTechniqueIds: ['T1001'],
        },
        logger
      );

      expect(result).toEqual({ settledByCap: false, keptHit: true, recorded: true });
    }
  );
});
