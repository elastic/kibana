/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Server } from 'http';
import type { ApiClientFixture } from '@kbn/scout';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { COMMON_API_HEADERS } from '../../../scout/api/fixtures/constants';
import {
  startDistributorMock,
  stopDistributorMock,
} from '../../../fixtures_support/distributor/distributor_mock';
import { loadDistributorRecording } from '../../../fixtures_support/distributor/load_recording';
import {
  deleteRecordedMetrics,
  loadRecordedMetrics,
} from '../../../fixtures_support/metrics/load_recorded_metrics';
import {
  createRunUnitId,
  rebaseRecordedMetrics,
} from '../../../fixtures_support/metrics/rebase_recorded_metrics';
import { loadRecordingFiles } from '../../../fixtures_support/recordings';
import { dummySecretsFor } from '../../../fixtures_support/unit_secrets';

const RECORDING = 'demo_run';
const { unit, expectedStats, manifest, documents, metricTemplates } = loadRecordingFiles(RECORDING);

// The recording keeps credential names only. The mock ignores the sealed values.
const secrets = dummySecretsFor(unit);

// Any change to the unit changes its YAML, so the recording has no exchange for it.
const UNRECORDED_UNIT = { ...unit, unrecorded: true };

// A new id per run: the replay mock matches the recorded path template, not the unit id.
const unitId = createRunUnitId(RECORDING);
const unitPath = (id: string) => `internal/streams/unit/${id}`;

/** The series buckets depend on how the window lines up with the bucket grid, so they are not compared. */
const withoutSeries = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(withoutSeries);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'series')
        .map(([key, nested]) => [key, withoutSeries(nested)])
    );
  }
  return value;
};

const request = (
  apiClient: ApiClientFixture,
  method: 'get' | 'put' | 'post',
  path: string,
  cookieHeader: Record<string, string>,
  body?: Record<string, unknown>
) =>
  apiClient[method](path, {
    headers: { ...COMMON_API_HEADERS, ...cookieHeader },
    responseType: 'json',
    ...(body ? { body } : {}),
  });

apiTest.describe(
  'Streams V2 unit replay of a recorded stack',
  { tag: tags.serverless.observability.complete },
  () => {
    let distributorMock: Server;
    let cookieHeader: Record<string, string>;
    let window: { start: string; end: string };

    apiTest.beforeAll(async ({ kbnClient, samlAuth, esClient, apiClient }) => {
      cookieHeader = (await samlAuth.asInteractiveUser('admin')).cookieHeader;
      await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
      distributorMock = startDistributorMock({ recording: loadDistributorRecording(RECORDING) });

      // The newest recorded document lands just before now, inside what the data stream accepts.
      const { documents: rebased, shiftMs } = rebaseRecordedMetrics({
        documents,
        anchor: new Date(Date.now() - 20_000),
        unitId,
      });
      await loadRecordedMetrics({ esClient, documents: rebased, metricTemplates });
      window = {
        start: new Date(Date.parse(manifest.window.start) + shiftMs).toISOString(),
        end: new Date(Date.parse(manifest.window.end) + shiftMs).toISOString(),
      };

      const put = await request(apiClient, 'put', unitPath(unitId), cookieHeader, {
        unit,
        secrets,
      });
      expect(put).toHaveStatusCode(200);
    });

    apiTest.afterAll(async ({ kbnClient, esClient, apiClient }) => {
      await stopDistributorMock(distributorMock);
      await deleteRecordedMetrics({ esClient, unitId });
      // Cleanup only: the dev-only reset removes the unit document.
      await request(apiClient, 'post', `${unitPath(unitId)}/_reset`, cookieHeader);
      await kbnClient.uiSettings.unset(OBSERVABILITY_STREAMS_ENABLE_CANVAS);
    });

    apiTest('stores the recorded unit under the generated id', async ({ apiClient }) => {
      const get = await request(apiClient, 'get', unitPath(unitId), cookieHeader);

      expect(get).toHaveStatusCode(200);
      expect(get.body.unit).toStrictEqual(unit);
    });

    apiTest('rejects an unrecorded unit and stores nothing', async ({ apiClient }) => {
      const path = unitPath(`${unitId}-unrecorded`);

      const put = await request(apiClient, 'put', path, cookieHeader, {
        unit: UNRECORDED_UNIT,
        secrets,
      });
      expect(put).toHaveStatusCode(502);
      expect(put.body.message).toContain('No recorded distributor exchange');

      expect(await request(apiClient, 'get', path, cookieHeader)).toHaveStatusCode(404);
    });

    apiTest('answers the stats the real stack gave for the same metrics', async ({ apiClient }) => {
      const stats = await request(apiClient, 'post', `${unitPath(unitId)}/_stats`, cookieHeader, {
        filter: { time_range: window },
      });

      expect(stats).toHaveStatusCode(200);
      expect(withoutSeries(stats.body.components)).toStrictEqual(expectedStats.components);
    });
  }
);
