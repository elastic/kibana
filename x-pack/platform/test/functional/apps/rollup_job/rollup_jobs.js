/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import datemath from '@kbn/datemath';
import expect from '@kbn/expect';
import { mockIndices } from './hybrid_index_helper';
import { MOCK_ROLLUP_INDEX_NAME, createMockRollupIndex } from './test_helpers';
import { RollupPageObject } from './rollup_page';

export default function (ctx) {
  const { getService, getPageObjects } = ctx;
  const config = getService('config');
  const PageObjects = getPageObjects(['common', 'security']);
  const rollup = new RollupPageObject(ctx);
  const security = getService('security');
  const esDeleteAllIndices = getService('esDeleteAllIndices');
  const kibanaServer = getService('kibanaServer');
  const es = getService('es');
  const testSubjects = getService('testSubjects');
  const isRunningCcs = config.get('esTestCluster.ccs') ? true : false;
  let remoteEs;
  if (isRunningCcs) {
    remoteEs = getService('remoteEs');
  }

  describe('rollup job', function () {
    // Since rollups can only be created once with the same name (even if you delete it),
    // we add the Date.now() to avoid name collision.
    const rollupJobName = 'rollup-to-be-' + Date.now();
    const targetIndexName = 'rollup-to-be';
    const indexPatternToUse = 'to-be*';
    const rollupSourceIndexPattern = isRunningCcs
      ? 'ftr-remote:' + indexPatternToUse
      : indexPatternToUse;
    const rollupSourceDataPrepend = 'to-be';
    const seedJobName = 'rollup-seed-' + Date.now();
    const seedSourceIndexName = 'rollup-seed-source';
    const seedTargetIndexName = 'rollup-seed-target';

    // make sure all dates have the same concept of "now"
    const now = new Date();
    const pastDates = [
      datemath.parse('now-1d', { forceNow: now }),
      datemath.parse('now-2d', { forceNow: now }),
      datemath.parse('now-3d', { forceNow: now }),
    ];
    before(async () => {
      // <issue for security roles not working as expected>
      // https://github.com/elastic/kibana/issues/143720
      // await security.testUser.setRoles(['manage_rollups_role', 'global_ccr_role']);
      await security.testUser.setRoles(['superuser']);

      // From 8.15, Es only allows creating a new rollup job when there is existing rollup usage in the cluster
      // We will simulate rollup usage by creating a mock-up rollup index
      await createMockRollupIndex(es);

      // Kibana hides the Rollup Jobs app until the cluster has a rollup job, so seed a stopped one locally
      await es.index({
        index: seedSourceIndexName,
        refresh: 'wait_for',
        document: { '@timestamp': now.toISOString(), foo_metric: 1 },
      });
      await es.rollup.putJob({
        id: seedJobName,
        index_pattern: seedSourceIndexName,
        rollup_index: seedTargetIndexName,
        cron: '0 0 0 ? * 7',
        page_size: 1000,
        groups: {
          date_histogram: { fixed_interval: '1d', field: '@timestamp', time_zone: 'UTC' },
        },
      });

      await PageObjects.common.navigateToApp('rollupJob');
    });

    it('lists the existing rollup job', async () => {
      await testSubjects.existOrFail('rollupJobsListTable');
      const jobList = await rollup.getJobList();
      expect(jobList.length).to.be(1);
    });

    it('create new rollup job', async () => {
      const interval = '1000ms';
      const esNode = isRunningCcs ? remoteEs : es;
      for (const day of pastDates) {
        await esNode.index(mockIndices(day, rollupSourceDataPrepend));
      }

      await rollup.createNewRollUpJob(
        rollupJobName,
        rollupSourceIndexPattern,
        targetIndexName,
        interval,
        ' ',
        true,
        { time: '*/10 * * * * ?', cron: true }
      );

      const jobList = await rollup.getJobList();
      expect(jobList.length).to.be(2);
    });

    after(async () => {
      await es.rollup.deleteJob({ id: seedJobName }, { ignore: [404] });

      // Stop the running rollup job.
      await es.transport.request({
        path: `/_rollup/job/${rollupJobName}/_stop?wait_for_completion=true`,
        method: 'POST',
      });
      // Delete the rollup job.
      await es.transport.request({
        path: `/_rollup/job/${rollupJobName}`,
        method: 'DELETE',
      });

      // Delete all data indices that were created.
      await esDeleteAllIndices(
        [targetIndexName, MOCK_ROLLUP_INDEX_NAME, seedSourceIndexName, seedTargetIndexName],
        false
      );
      if (isRunningCcs) {
        await esDeleteAllIndices([indexPatternToUse], true);
      } else {
        await esDeleteAllIndices([indexPatternToUse], false);
      }
      await kibanaServer.savedObjects.cleanStandardList();
      await security.testUser.restoreDefaults();
    });
  });
}
