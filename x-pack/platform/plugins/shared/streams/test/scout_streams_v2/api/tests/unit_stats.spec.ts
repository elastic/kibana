/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { componentsWithAllIncludes, flattenStats } from '@kbn/streams-recordings';
import { COMMON_API_HEADERS } from '../../../scout/api/fixtures/constants';
import { storeRecordedUnit } from '../fixtures/stored_unit';
import type { StoredUnit } from '../fixtures/stored_unit';

/** A recording of a unit with every component and only successful traffic. */
const RECORDING = 'all_components_successful_traffic';

const INCOMING_TOTAL_PATH = 'destinations.es-production.events.incoming.total.value';

/**
 * POST /internal/streams/unit/{id}/_stats, over the metrics of a recording of a real local stack.
 * The status codes of the route are covered by its route tests and the privileges spec. These
 * tests check what only real data shows: that the answer of the stats client reaches the response.
 */
apiTest.describe(
  'POST /internal/streams/unit/{id}/_stats',
  { tag: tags.serverless.observability.complete },
  () => {
    let unit: StoredUnit;
    let cookieHeader: Record<string, string>;

    const getStats = async (apiClient: ApiClientFixture, body: object) => {
      const response = await apiClient.post(`${unit.unitPath}/_stats`, {
        headers: { ...COMMON_API_HEADERS, ...cookieHeader },
        responseType: 'json',
        body,
      });
      expect(response).toHaveStatusCode(200);
      return response.body;
    };

    apiTest.beforeAll(async ({ apiClient, esClient, kbnClient, samlAuth }) => {
      cookieHeader = (await samlAuth.asInteractiveUser('admin')).cookieHeader;
      await kbnClient.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
      unit = await storeRecordedUnit({ apiClient, cookieHeader, esClient, recording: RECORDING });
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await unit?.remove();
      await kbnClient.uiSettings.unset(OBSERVABILITY_STREAMS_ENABLE_CANVAS);
    });

    apiTest('answers what the real stack answered for the same window', async ({ apiClient }) => {
      const body = await getStats(apiClient, { filter: { time_range: unit.window } });

      // Flattened, so a failure lists only the paths that differ.
      expect(flattenStats(body.components)).toStrictEqual(
        flattenStats(unit.expectedStats.components)
      );
    });

    apiTest('answers the series that the include options ask for', async ({ apiClient }) => {
      const body = await getStats(apiClient, {
        filter: { time_range: unit.window },
        components: componentsWithAllIncludes(unit.unit),
      });

      expect(flattenStats(body.components)).toStrictEqual(
        flattenStats(unit.expectedStatsWithIncludes.components)
      );
    });

    apiTest(
      'counts fewer items for the second half of the window than for all of it',
      async ({ apiClient }) => {
        const { start, end } = unit.window;
        const middle = new Date((Date.parse(start) + Date.parse(end)) / 2).toISOString();

        const all = await getStats(apiClient, { filter: { time_range: unit.window } });
        const half = await getStats(apiClient, { filter: { time_range: { start: middle, end } } });

        const allTotal = Number(flattenStats(all.components)[INCOMING_TOTAL_PATH]);
        const halfTotal = Number(flattenStats(half.components)[INCOMING_TOTAL_PATH]);
        expect(halfTotal).toBeGreaterThan(0);
        expect(halfTotal).toBeLessThan(allTotal);
      }
    );

    apiTest('reports no data for a window before the recording', async ({ apiClient }) => {
      const start = Date.parse(unit.window.start);
      const body = await getStats(apiClient, {
        filter: {
          time_range: {
            start: new Date(start - 3_600_000).toISOString(),
            end: new Date(start - 1_800_000).toISOString(),
          },
        },
      });

      expect(flattenStats(body.components)[INCOMING_TOTAL_PATH]).toBeNull();
    });
  }
);
