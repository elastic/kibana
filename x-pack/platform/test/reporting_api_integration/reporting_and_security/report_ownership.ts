/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import { INTERNAL_ROUTES, PUBLIC_ROUTES } from '@kbn/reporting-common';
import type { ReportSource } from '@kbn/reporting-common/types';
import type { JobParamsCSV } from '@kbn/reporting-export-types-csv-common';
import { REPORTING_DATA_STREAM_WILDCARD_WITH_LEGACY } from '@kbn/reporting-server';
import type { FtrProviderContext } from '../ftr_provider_context';

const csvPayload: JobParamsCSV = {
  browserTimezone: 'UTC',
  title: 'report ownership',
  objectType: 'search',
  searchSource: {
    version: true,
    fields: [{ field: '*', include_unmapped: true }],
    index: '5193f870-d861-11e9-a311-0fa548c5f953',
  } as unknown as SerializedSearchSourceFields,
  columns: [],
  version: '7.13.0',
};

export default function ({ getService }: FtrProviderContext) {
  const es = getService('es');
  const reportingAPI = getService('reportingAPI');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  // The reporting API service loads asynchronously, so read its users in a hook.
  let username: string;
  let password: string;

  const getReportSource = async (id: string) => {
    const { hits } = await es.search<ReportSource>({
      index: REPORTING_DATA_STREAM_WILDCARD_WITH_LEGACY,
      query: { ids: { values: [id] } },
    });
    return hits.hits[0]?._source;
  };

  // Rewrites the stored owner, as a report written by a different principal would have it.
  const setReportOwnerIds = async (id: string, createdById: string[] | null) => {
    await es.updateByQuery({
      index: REPORTING_DATA_STREAM_WILDCARD_WITH_LEGACY,
      query: { ids: { values: [id] } },
      script:
        createdById === null
          ? { source: `ctx._source.remove('created_by_id')` }
          : { source: 'ctx._source.created_by_id = params.ids', params: { ids: createdById } },
      refresh: true,
    });
  };

  const getAs = (path: string) =>
    supertestWithoutAuth.get(path).auth(username, password).set('kbn-xsrf', 'xxx');

  const listIds = async () => {
    const res = await reportingAPI.listReports(username, password);
    return res.body.map((report: { id: string }) => report.id);
  };

  describe('Report ownership', () => {
    let reportId: string;

    before(async () => {
      username = reportingAPI.REPORTING_USER_USERNAME;
      password = reportingAPI.REPORTING_USER_PASSWORD;
      await reportingAPI.initEcommerce();

      const res = await reportingAPI.generateCsv(csvPayload, username, password);
      expect(res.status).to.eql(200);
      reportId = res.body.job.id;
      await reportingAPI.waitForJobToFinish(res.body.path, true, username, password);
    });

    after(async () => {
      await reportingAPI.teardownEcommerce();
      await reportingAPI.deleteAllReports();
    });

    it('stores realm-aware owner IDs on new reports', async () => {
      const source = await getReportSource(reportId);
      expect(source?.created_by).to.be(username);
      expect(source?.created_by_id).to.contain(`realm:["native","default_native","${username}"]`);
    });

    describe('for a report owned by the same username in another realm', () => {
      let countBefore: number;

      before(async () => {
        countBefore = Number((await getAs(INTERNAL_ROUTES.JOBS.COUNT).expect(200)).text);
        await setReportOwnerIds(reportId, [`realm:["file","default_file","${username}"]`]);
      });

      it('is not listed', async () => {
        expect(await listIds()).not.to.contain(reportId);
      });

      it('is not counted', async () => {
        const res = await getAs(INTERNAL_ROUTES.JOBS.COUNT).expect(200);
        expect(Number(res.text)).to.be(countBefore - 1);
      });

      it('cannot be read or downloaded', async () => {
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${reportId}`).expect(404);
        await getAs(`${PUBLIC_ROUTES.JOBS.DOWNLOAD_PREFIX}/${reportId}`).expect(404);
      });

      it('cannot be deleted', async () => {
        await supertestWithoutAuth
          .delete(`${PUBLIC_ROUTES.JOBS.DELETE_PREFIX}/${reportId}`)
          .auth(username, password)
          .set('kbn-xsrf', 'xxx')
          .expect(404);
        expect(await getReportSource(reportId)).not.to.be(undefined);
      });
    });

    it('still matches reports created before owner IDs were recorded by username', async () => {
      await setReportOwnerIds(reportId, null);

      expect(await listIds()).to.contain(reportId);
      await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${reportId}`).expect(200);
    });
  });
}
