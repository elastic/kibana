/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, EsClient } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  dummySecretsFor,
  loadDistributorRecording,
  replayRecordedMetrics,
  startDistributorMock,
  stopDistributorMock,
} from '@kbn/streams-recordings';
import type { ReplayedMetrics } from '@kbn/streams-recordings';
import { COMMON_API_HEADERS } from '../../../scout/api/fixtures/constants';

export interface StoredUnit extends ReplayedMetrics {
  /** The route path of the stored unit, `internal/streams/unit/<id>`. */
  unitPath: string;
  /** Stops the mock distributor, removes the metrics and resets the unit. */
  remove: () => Promise<void>;
}

/**
 * Sets up a test for a Streams unit endpoint from a recording: loads its metrics under a run-unique
 * unit id, and stores its unit through the real `PUT` route, which reaches a mock distributor that
 * answers from the recording. It asserts only that the unit is stored. The Kibana of the test needs
 * the distributor URL and the encryption key path of the `streams_v2` config set.
 */
export const storeRecordedUnit = async ({
  apiClient,
  cookieHeader,
  esClient,
  recording,
}: {
  apiClient: ApiClientFixture;
  cookieHeader: Record<string, string>;
  esClient: EsClient;
  recording: string;
}): Promise<StoredUnit> => {
  const headers = { ...COMMON_API_HEADERS, ...cookieHeader };
  const distributorMock = await startDistributorMock({
    recording: loadDistributorRecording(recording),
  });
  const replayed = await replayRecordedMetrics({ esClient, recording });
  const unitPath = `internal/streams/unit/${replayed.unitId}`;

  const put = await apiClient.put(unitPath, {
    headers,
    responseType: 'json',
    body: { unit: replayed.unit, secrets: dummySecretsFor(replayed.unit) },
  });
  expect(put).toHaveStatusCode(200);

  return {
    ...replayed,
    unitPath,
    remove: async () => {
      await stopDistributorMock(distributorMock);
      await replayed.remove();
      // The dev-only reset removes the unit document.
      await apiClient.post(`${unitPath}/_reset`, { headers, responseType: 'json' });
    },
  };
};
