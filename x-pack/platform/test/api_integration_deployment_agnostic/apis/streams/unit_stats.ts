/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { flattenStats } from '@kbn/streams-plugin/test/fixtures_support/metrics/stats_paths';
import { componentsWithAllIncludes } from '@kbn/streams-plugin/test/fixtures_support/stats_requests';
import type { DeploymentAgnosticFtrProviderContext } from '../../ftr_provider_context';
import type { SupertestWithRoleScope } from '../../services/role_scoped_supertest';
import { storeReplayedUnit } from './helpers/replayed_unit';
import type { ReplayedUnit } from './helpers/replayed_unit';

/** A recording of a unit with every component and only successful traffic. */
const RECORDING = 'all_components_successful_traffic';

const INCOMING_TOTAL_PATH = 'destinations.es-prod.events.incoming.total.value';

/**
 * POST /internal/streams/unit/{id}/_stats, over the metrics of a recording of a real local stack.
 * The status codes of the route are covered by its route tests and the privileges spec. These tests
 * check what only real data shows: that the answer of the stats client reaches the response.
 */
export default function ({ getService }: DeploymentAgnosticFtrProviderContext) {
  const roleScopedSupertest = getService('roleScopedSupertest');
  const kibanaServer = getService('kibanaServer');
  const esClient = getService('es');

  describe('POST /internal/streams/unit/{id}/_stats', function () {
    let supertest: SupertestWithRoleScope;
    let unit: ReplayedUnit;

    const getStats = async (body: object) => {
      const { body: response } = await supertest
        .post(`${unit.unitPath}/_stats`)
        .set('elastic-api-version', '1')
        .send(body)
        .expect(200);
      return response;
    };

    before(async () => {
      supertest = await roleScopedSupertest.getSupertestWithRoleScope('admin', {
        useCookieHeader: true,
        withInternalHeaders: true,
      });
      await kibanaServer.uiSettings.update({ [OBSERVABILITY_STREAMS_ENABLE_CANVAS]: true });
      unit = await storeReplayedUnit({ supertest, esClient, recording: RECORDING });
    });

    after(async () => {
      await unit?.remove();
      await kibanaServer.uiSettings.unset(OBSERVABILITY_STREAMS_ENABLE_CANVAS);
    });

    it('answers what the real stack answered for the same window', async () => {
      const body = await getStats({ filter: { time_range: unit.window } });

      // Flattened, so a failure lists only the paths that differ.
      expect(flattenStats(body.components)).to.eql(flattenStats(unit.expectedStats.components));
    });

    it('answers the series that the include options ask for', async () => {
      const body = await getStats({
        filter: { time_range: unit.window },
        components: componentsWithAllIncludes(unit.unit),
      });

      expect(flattenStats(body.components)).to.eql(
        flattenStats(unit.expectedStatsWithIncludes.components)
      );
    });

    it('counts fewer items for the second half of the window than for all of it', async () => {
      const { start, end } = unit.window;
      const middle = new Date((Date.parse(start) + Date.parse(end)) / 2).toISOString();

      const all = await getStats({ filter: { time_range: unit.window } });
      const half = await getStats({ filter: { time_range: { start: middle, end } } });

      const allTotal = flattenStats(all.components)[INCOMING_TOTAL_PATH];
      const halfTotal = flattenStats(half.components)[INCOMING_TOTAL_PATH];
      expect(Number(halfTotal)).to.be.greaterThan(0);
      expect(Number(halfTotal)).to.be.lessThan(Number(allTotal));
    });

    it('reports no data for a window before the recording', async () => {
      const start = Date.parse(unit.window.start);
      const body = await getStats({
        filter: {
          time_range: {
            start: new Date(start - 3_600_000).toISOString(),
            end: new Date(start - 1_800_000).toISOString(),
          },
        },
      });

      expect(flattenStats(body.components)[INCOMING_TOTAL_PATH]).to.be(null);
    });
  });
}
