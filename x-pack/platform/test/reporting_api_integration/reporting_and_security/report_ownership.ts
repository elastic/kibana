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
import rison from '@kbn/rison';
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

/** Basic credentials or an encoded API key to send with a request. */
type Credentials = { username: string; password: string } | { apiKey: string };

interface ApiKey {
  id: string;
  encoded: string;
}

export default function ({ getService }: FtrProviderContext) {
  const es = getService('es');
  const reportingAPI = getService('reportingAPI');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  // The reporting API service loads asynchronously, so read its users in a hook.
  let user: { username: string; password: string };

  const getReportSource = async (id: string) => {
    // Deletes are not refreshed, so refresh before searching for the report.
    await es.indices.refresh({ index: REPORTING_DATA_STREAM_WILDCARD_WITH_LEGACY });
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

  const withCredentials = <T extends ReturnType<typeof supertestWithoutAuth.get>>(
    request: T,
    credentials: Credentials
  ): T => {
    const authenticated =
      'apiKey' in credentials
        ? request.set('Authorization', `ApiKey ${credentials.apiKey}`)
        : request.auth(credentials.username, credentials.password);
    return authenticated.set('kbn-xsrf', 'xxx') as T;
  };

  const getAs = (path: string, credentials: Credentials = user) =>
    withCredentials(supertestWithoutAuth.get(path), credentials);

  const deleteAs = (id: string, credentials: Credentials = user) =>
    withCredentials(
      supertestWithoutAuth.delete(`${PUBLIC_ROUTES.JOBS.DELETE_PREFIX}/${id}`),
      credentials
    );

  const listIds = async (credentials: Credentials = user): Promise<string[]> => {
    const res = await getAs(`${INTERNAL_ROUTES.JOBS.LIST}?page=0&size=100`, credentials).expect(
      200
    );
    return res.body.map((report: { id: string }) => report.id);
  };

  /** Generates a CSV report and waits for it to finish, returning its ID. */
  const generateReport = async (credentials: Credentials = user) => {
    const res = await withCredentials(
      supertestWithoutAuth.post('/api/reporting/generate/csv_searchsource'),
      credentials
    )
      .send({ jobParams: rison.encode(csvPayload) })
      .expect(200);
    // Waiting reads the report as its human owner, which also checks they can see it.
    await reportingAPI.waitForJobToFinish(res.body.path, true, user.username, user.password);
    return res.body.job.id as string;
  };

  // Creates an API key owned by the reporting user without granting them API key privileges.
  const grantApiKey = async (name: string): Promise<ApiKey> => {
    const { id, encoded } = await es.security.grantApiKey({
      grant_type: 'password',
      username: user.username,
      password: user.password,
      api_key: { name },
    });
    return { id, encoded };
  };

  describe('Report ownership', () => {
    before(async () => {
      user = {
        username: reportingAPI.REPORTING_USER_USERNAME,
        password: reportingAPI.REPORTING_USER_PASSWORD,
      };
      await reportingAPI.initEcommerce();
    });

    after(async () => {
      await reportingAPI.teardownEcommerce();
      await reportingAPI.deleteAllReports();
    });

    describe('with basic authentication', () => {
      let reportId: string;

      before(async () => {
        reportId = await generateReport();
      });

      it('stores realm-aware owner IDs on new reports', async () => {
        const source = await getReportSource(reportId);
        expect(source?.created_by).to.be(user.username);
        expect(source?.created_by_id).to.contain(
          `realm:["native","default_native","${user.username}"]`
        );
        expect(source?.created_by_api_key_id).to.be(undefined);
      });

      it('lets the owner list, read and download the report', async () => {
        expect(await listIds()).to.contain(reportId);
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${reportId}`).expect(200);
        await getAs(`${PUBLIC_ROUTES.JOBS.DOWNLOAD_PREFIX}/${reportId}`).expect(200);
      });

      describe('for a report owned by the same username in another realm', () => {
        let countBefore: number;

        before(async () => {
          countBefore = Number((await getAs(INTERNAL_ROUTES.JOBS.COUNT).expect(200)).text);
          await setReportOwnerIds(reportId, [`realm:["file","default_file","${user.username}"]`]);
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
          await deleteAs(reportId).expect(404);
          expect(await getReportSource(reportId)).not.to.be(undefined);
        });
      });

      describe('for a report created before owner IDs were recorded', () => {
        before(async () => {
          await setReportOwnerIds(reportId, null);
        });

        it('still matches by username', async () => {
          expect(await listIds()).to.contain(reportId);
          await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${reportId}`).expect(200);
        });

        it('can be deleted by its owner', async () => {
          await deleteAs(reportId).expect(200);
          expect(await getReportSource(reportId)).to.be(undefined);
        });
      });
    });

    describe('with API keys', () => {
      let keyA: ApiKey;
      let keyB: ApiKey;
      let keyReportId: string;
      let userReportId: string;

      before(async () => {
        keyA = await grantApiKey('report-ownership-a');
        keyB = await grantApiKey('report-ownership-b');
        keyReportId = await generateReport({ apiKey: keyA.encoded });
        userReportId = await generateReport();
      });

      after(async () => {
        await es.security.invalidateApiKey({ ids: [keyA.id, keyB.id] });
      });

      it("stores the API key's ID and its creator's IDs", async () => {
        const source = await getReportSource(keyReportId);
        expect(source?.created_by_api_key_id).to.be(keyA.id);
        expect(source?.created_by_id).to.contain(
          `realm:["native","default_native","${user.username}"]`
        );
      });

      it('lets the key list, read and download its report', async () => {
        const credentials = { apiKey: keyA.encoded };
        expect(await listIds(credentials)).to.contain(keyReportId);
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${keyReportId}`, credentials).expect(200);
        await getAs(`${PUBLIC_ROUTES.JOBS.DOWNLOAD_PREFIX}/${keyReportId}`, credentials).expect(
          200
        );
      });

      it("lets the key's creator see reports created with the key", async () => {
        expect(await listIds()).to.contain(keyReportId);
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${keyReportId}`).expect(200);
      });

      it("hides the report from the creator's other API keys", async () => {
        const credentials = { apiKey: keyB.encoded };
        expect(await listIds(credentials)).not.to.contain(keyReportId);
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${keyReportId}`, credentials).expect(404);
        await deleteAs(keyReportId, credentials).expect(404);
      });

      it("hides the creator's own reports from the key", async () => {
        const credentials = { apiKey: keyA.encoded };
        expect(await listIds(credentials)).not.to.contain(userReportId);
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${userReportId}`, credentials).expect(404);
      });

      it('lets the key see reports created before owner IDs were recorded', async () => {
        await setReportOwnerIds(userReportId, null);

        const credentials = { apiKey: keyA.encoded };
        expect(await listIds(credentials)).to.contain(userReportId);
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${userReportId}`, credentials).expect(200);
      });

      it("keeps a report from a key whose creator wasn't resolved to that key", async () => {
        // Reports from keys whose creator can't be looked up carry only the key's ID.
        await setReportOwnerIds(keyReportId, null);

        expect(await listIds()).not.to.contain(keyReportId);
        await getAs(`${INTERNAL_ROUTES.JOBS.INFO_PREFIX}/${keyReportId}`).expect(404);
        expect(await listIds({ apiKey: keyA.encoded })).to.contain(keyReportId);
      });

      it('lets the key delete its report', async () => {
        await deleteAs(keyReportId, { apiKey: keyA.encoded }).expect(200);
        expect(await getReportSource(keyReportId)).to.be(undefined);
      });
    });
  });
}
