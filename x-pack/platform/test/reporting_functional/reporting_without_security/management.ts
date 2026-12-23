/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import rison from '@kbn/rison';
import type { FtrProviderContext } from '../ftr_provider_context';

// A PNG v2 job for the markdown visualization in the ecommerce archive
const JOB_PARAMS_ECOM_MARKDOWN = rison.encode({
  browserTimezone: 'UTC',
  layout: { dimensions: { height: 354.6000061035156, width: 768 }, id: 'png' },
  locatorParams: {
    id: 'VISUALIZE_APP_LOCATOR',
    params: {
      visId: '4a36acd0-7ac3-11ea-b69c-cf0d7935cd67',
      timeRange: { from: 'now-15m', to: 'now' },
    },
  },
  objectType: 'visualization',
  title: 'Tiểu thuyết',
});

// eslint-disable-next-line import/no-default-export
export default ({ getPageObjects, getService }: FtrProviderContext) => {
  const PageObjects = getPageObjects(['common', 'reporting']);
  const log = getService('log');
  const supertest = getService('supertestWithoutAuth');
  const kibanaServer = getService('kibanaServer');
  const testSubjects = getService('testSubjects');
  const reportingApi = getService('reportingAPI');
  const ecommerceSOPath =
    'x-pack/platform/test/functional/fixtures/kbn_archives/reporting/ecommerce.json';

  const postJobJSON = async (
    apiPath: string,
    jobJSON: object = {}
  ): Promise<{ path: string; status: number }> => {
    log.debug(`postJobJSON((${apiPath}): ${JSON.stringify(jobJSON)})`);
    const { body, status } = await supertest.post(apiPath).set('kbn-xsrf', 'xxx').send(jobJSON);
    return { status, path: body.path };
  };

  describe('Polling for jobs', () => {
    beforeEach(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await kibanaServer.importExport.load(ecommerceSOPath);
    });

    afterEach(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await kibanaServer.importExport.unload(ecommerceSOPath);
      await reportingApi.deleteAllReports();
    });

    it('Displays new jobs', async () => {
      await PageObjects.common.navigateToApp('reporting');
      await testSubjects.existOrFail('reportJobListing', { timeout: 200000 });

      // post new job
      const { status } = await postJobJSON(`/api/reporting/generate/pngV2`, {
        jobParams: JOB_PARAMS_ECOM_MARKDOWN,
      });
      expect(status).to.be(200);

      await PageObjects.common.sleep(3000); // Wait an amount of time for auto-polling to refresh the jobs

      const [firstTitleElem] = await testSubjects.findAll('reportingListItemObjectTitle');
      const tableCellText = await firstTitleElem.getVisibleText();
      expect(tableCellText).to.be(`Tiểu thuyết`);
    });

    describe('Schedules', () => {
      it('allows user with reporting privileges to navigate to the Schedules tab', async () => {
        await PageObjects.common.navigateToApp('reporting');
        await (await testSubjects.find('reportingTabs-schedules')).click();
        await testSubjects.existOrFail('reportSchedulesTable');
      });
    });
  });
};
