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

const EMPTY_UNIT = { sources: [], destinations: [], pipelines: [] };
// Any change to the unit changes its YAML, so the recording has no exchange for it.
const UNRECORDED_UNIT = { ...EMPTY_UNIT, unrecorded: true };

// A new id per run: the replay mock matches the recorded path template, not the unit id.
const runId = Date.now().toString(36);
const unitPath = (name: string) => `internal/streams/unit/scout-replay-${name}-${runId}`;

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
  'Streams V2 unit save through the distributor replay mock',
  { tag: tags.serverless.observability.complete },
  () => {
    let distributorMock: Server;
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ kbnClient, samlAuth }) => {
      cookieHeader = (await samlAuth.asInteractiveUser('admin')).cookieHeader;
      await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
      distributorMock = startDistributorMock({
        recording: loadDistributorRecording('empty_unit'),
      });
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await stopDistributorMock(distributorMock);
      await kbnClient.uiSettings.unset(OBSERVABILITY_STREAMS_ENABLE_CANVAS);
    });

    apiTest('stores a recorded unit under a generated id', async ({ apiClient }) => {
      const path = unitPath('stored');

      const put = await request(apiClient, 'put', path, cookieHeader, { unit: EMPTY_UNIT });
      expect(put).toHaveStatusCode(200);
      expect(put.body.acknowledged).toBe(true);

      const get = await request(apiClient, 'get', path, cookieHeader);
      expect(get).toHaveStatusCode(200);
      expect(get.body.unit).toStrictEqual(EMPTY_UNIT);

      // Cleanup only: the dev-only reset removes the unit document.
      await request(apiClient, 'post', `${path}/_reset`, cookieHeader);
    });

    apiTest('rejects an unrecorded unit and stores nothing', async ({ apiClient }) => {
      const path = unitPath('unrecorded');

      const put = await request(apiClient, 'put', path, cookieHeader, { unit: UNRECORDED_UNIT });
      expect(put).toHaveStatusCode(502);
      expect(put.body.message).toContain('No recorded distributor exchange');

      expect(await request(apiClient, 'get', path, cookieHeader)).toHaveStatusCode(404);
    });
  }
);
