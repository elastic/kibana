/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, KbnClient } from '@kbn/scout';
import {
  startDistributorMock,
  stopDistributorMock,
} from '@kbn/streams-plugin/test/fixtures_support/distributor/distributor_mock';
import { loadDistributorRecording } from '@kbn/streams-plugin/test/fixtures_support/distributor/load_recording';
import { replayRecordedMetrics } from '@kbn/streams-plugin/test/fixtures_support/replay_metrics';
import { dummySecretsFor } from '@kbn/streams-plugin/test/fixtures_support/unit_secrets';

/** The Map of the page objects always opens this unit. */
const UNIT_ID = 'default';
const UNIT_PATH = `/internal/streams/unit/${UNIT_ID}`;
const INTERNAL_HEADERS = {
  'elastic-api-version': '1',
  'x-elastic-internal-origin': 'kibana',
};

export interface UnitTraffic {
  /** Removes the metrics and the unit. Call it in `afterAll`. */
  tearDown: () => Promise<void>;
}

/**
 * Gives the Map a saved unit with the traffic of one state, so a test can open it and look at what
 * the Map shows. The states are the recordings in `streams/test/fixtures/recordings`. The unit is
 * saved through the real route, and the metrics land just before now.
 */
export const setUpUnitTraffic = async ({
  kbnClient,
  esClient,
  state,
}: {
  kbnClient: KbnClient;
  esClient: EsClient;
  state: string;
}): Promise<UnitTraffic> => {
  const distributorMock = startDistributorMock({ recording: loadDistributorRecording(state) });
  const replayed = await replayRecordedMetrics({ esClient, recording: state, unitId: UNIT_ID });

  await kbnClient.request({
    method: 'PUT',
    path: UNIT_PATH,
    headers: INTERNAL_HEADERS,
    body: { unit: replayed.unit, secrets: dummySecretsFor(replayed.unit) },
  });

  return {
    tearDown: async () => {
      await stopDistributorMock(distributorMock);
      await replayed.remove();
      // The dev-only reset removes the unit document.
      await kbnClient.request({
        method: 'POST',
        path: `${UNIT_PATH}/_reset`,
        headers: INTERNAL_HEADERS,
      });
    },
  };
};
