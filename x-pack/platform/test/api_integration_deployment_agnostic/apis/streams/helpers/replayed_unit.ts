/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  startDistributorMock,
  stopDistributorMock,
} from '@kbn/streams-plugin/test/fixtures_support/distributor/distributor_mock';
import { loadDistributorRecording } from '@kbn/streams-plugin/test/fixtures_support/distributor/load_recording';
import type { MetricsEsClient } from '@kbn/streams-plugin/test/fixtures_support/metrics/load_recorded_metrics';
import { replayRecordedMetrics } from '@kbn/streams-plugin/test/fixtures_support/replay_metrics';
import type { ReplayedMetrics } from '@kbn/streams-plugin/test/fixtures_support/replay_metrics';
import { dummySecretsFor } from '@kbn/streams-plugin/test/fixtures_support/unit_secrets';
import type { SupertestWithRoleScope } from '../../../services/role_scoped_supertest';

export interface ReplayedUnit extends ReplayedMetrics {
  /** The route path of the stored unit, `/internal/streams/unit/<id>`. */
  unitPath: string;
  /** Stops the mock distributor, removes the metrics and resets the unit. */
  remove: () => Promise<void>;
}

/**
 * Sets up a test for a Streams unit endpoint from a recording: loads its metrics under a run-unique
 * unit id, and stores its unit through the real `PUT` route, which reaches a mock distributor that
 * answers from the recording. It asserts nothing. The Kibana of the test needs the distributor URL
 * and the encryption key path of the Streams unit config.
 */
export const storeReplayedUnit = async ({
  supertest,
  esClient,
  recording,
}: {
  supertest: SupertestWithRoleScope;
  esClient: MetricsEsClient;
  recording: string;
}): Promise<ReplayedUnit> => {
  const distributorMock = startDistributorMock({ recording: loadDistributorRecording(recording) });
  const replayed = await replayRecordedMetrics({ esClient, recording });
  const unitPath = `/internal/streams/unit/${replayed.unitId}`;

  await supertest
    .put(unitPath)
    .set('elastic-api-version', '1')
    .send({ unit: replayed.unit, secrets: dummySecretsFor(replayed.unit) })
    .expect(200);

  return {
    ...replayed,
    unitPath,
    remove: async () => {
      await stopDistributorMock(distributorMock);
      await replayed.remove();
      // The dev-only reset removes the unit document.
      await supertest.post(`${unitPath}/_reset`).set('elastic-api-version', '1');
    },
  };
};
