/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import expect from '@kbn/expect';

import type { Datafeed } from '@kbn/ml-common-types/anomaly_detection_jobs/datafeed';
import type { Job } from '@kbn/ml-common-types/anomaly_detection_jobs/job';
import { DATAFEED_STATE, JOB_STATE } from '@kbn/ml-plugin/common';
import type { FtrProviderContext } from '../../../ftr_provider_context';
import { USER } from '../../../services/ml/security_common';
import { getCommonRequestHeader } from '../../../services/ml/common_api';

export default ({ getService }: FtrProviderContext) => {
  const es = getService('es');
  const esArchiver = getService('esArchiver');
  const supertest = getService('supertestWithoutAuth');
  const ml = getService('ml');

  const catJobId = `test_top_cat`;
  const catDatafeedId = `datafeed-${catJobId}`;

  const job: Job = {
    job_id: catJobId,
    description: '',
    groups: [],
    analysis_config: {
      bucket_span: '15m',
      detectors: [
        {
          function: 'count',
          by_field_name: 'mlcategory',
        },
      ],
      influencers: ['mlcategory'],
      per_partition_categorization: {
        enabled: false,
        stop_on_warn: false,
      },
      categorization_field_name: 'field3',
    },
    data_description: {
      time_field: '@timestamp',
    },
    custom_settings: {
      created_by: 'categorization-wizard',
    },
    analysis_limits: {
      model_memory_limit: '11MB',
    },
    model_plot_config: {
      enabled: false,
      annotations_enabled: false,
    },
  } as unknown as Job;

  const datafeed: Datafeed = {
    datafeed_id: `datafeed-${catJobId}`,
    job_id: catJobId,
    indices: ['ft_categorization_small'],
    query: {
      bool: {
        must: [
          {
            match_all: {},
          },
        ],
      },
    },
    runtime_mappings: {},
  } as unknown as Datafeed;

  const expectedCategory3 = {
    job_id: 'test_top_cat',
    category_id: 3,
    terms:
      'failed to execute bulk item index index testing-twitter-pycon-realtime doc source n/a actual length max length',
    regex:
      '.*?failed.+?to.+?execute.+?bulk.+?item.+?index.+?index.+?testing-twitter-pycon-realtime.+?doc.+?source.+?n/a.+?actual.+?length.+?max.+?length.*',
    max_matching_length: 1101,
    examples: [
      '[0] failed to execute bulk item (index) index {[testing-twitter-pycon-realtime][_doc][1115075670953136128], source[n/a, actual length: [4.9kb], max length: 2kb]}\njava.lang.IllegalArgumentException: Limit of total fields [1000] in index [testing-twitter-pycon-realtime] has been exceeded\n\tat org.elasticsearch.index.mapper.MapperService.checkTotalFieldsLimit(MapperService.java:602) ~[elasticsearch-7.0.0-SNAPSHOT.jar:7.0.0-SNAPSHOT]\n\tat org.elasticsearch.index.mapper.MapperService.internalMerge(MapperService.java:506) ~[elasticsearch-7.0.0-SNAPSHOT.jar:7.0.0-SNAPSHOT]\n\tat org.elasticsearch.index.mapper.MapperService.internalMerge(MapperService.java:398) ~[elasticsearch-7.0.0-SNAPSHOT.jar:7.0.0-SNAPSHOT]\n\tat org.elasticsearch.index.mapper.MapperService.merge(MapperService.java:331) ~[elasticsearch-7.0.0-SNAPSHOT.jar:7.0.0-SNAPSHOT]\n\tat org.elasticsearch.cluster.metadata.MetaDataMappingService$PutMappingExecutor.applyRequest(MetaDataMappingService.java:315) ~[elasticsearch-7.0.0-SNAPSHOT....',
    ],
    grok_pattern:
      '.*?%{NUMBER:field}.+?failed.+?to.+?execute.+?bulk.+?item.+?index.+?index.+?testing-twitter-pycon-realtime.+?doc.+?%{NUMBER:field2}.+?source.+?n/a.+?actual.+?length.+?max.+?length.+?%{NUMBER:field3}.*',
    num_matches: 1,
    result_type: 'category_definition',
    mlcategory: '3',
  };

  async function runTopCategoriesRequest(jobId: string, count = 5) {
    const { body, status } = await supertest
      .post(`/internal/ml/jobs/top_categories`)
      .auth(USER.ML_POWERUSER, ml.securityCommon.getPasswordForUser(USER.ML_POWERUSER))
      .set(getCommonRequestHeader('1'))
      .send({ jobId, count });
    ml.api.assertResponseStatusCode(200, status, body);

    return body;
  }

  async function runGetCategoryRequest(
    jobId: string,
    categoryId: string,
    expectedStatusCode = 200
  ) {
    const { body, status } = await supertest
      .get(`/internal/ml/anomaly_detectors/${jobId}/results/categories/${categoryId}`)
      .auth(USER.ML_POWERUSER, ml.securityCommon.getPasswordForUser(USER.ML_POWERUSER))
      .set(getCommonRequestHeader('1'));
    ml.api.assertResponseStatusCode(expectedStatusCode, status, body);

    return body;
  }

  describe('Categorization job results', function () {
    before(async () => {
      await esArchiver.loadIfNeeded(
        'x-pack/platform/test/fixtures/es_archives/ml/categorization_small'
      );
      await ml.testResources.setKibanaTimeZoneToUTC();

      await ml.api.createAnomalyDetectionJob(job);
      await ml.api.createDatafeed(datafeed);
      await ml.api.openAnomalyDetectionJob(job.job_id);
      await ml.api.startDatafeed(catDatafeedId, { start: '0', end: String(Date.now()) });
      await ml.api.waitForDatafeedState(catDatafeedId, DATAFEED_STATE.STOPPED);
      await ml.api.waitForJobState(catJobId, JOB_STATE.CLOSED);
    });

    after(async () => {
      await ml.api.cleanMlIndices();
      await ml.testResources.cleanMLSavedObjects();
    });

    it('should have the correct top categories', async () => {
      const { categories: allCategories } = await es.ml.getCategories({
        job_id: catJobId,
        page: { from: 0, size: 100 },
      });
      expect(allCategories.length).to.eql(21);

      const expectedTopCategories = [...allCategories]
        .sort(
          (a, b) => (b.num_matches ?? 0) - (a.num_matches ?? 0) || a.category_id - b.category_id
        )
        .slice(0, 5)
        .map((category) => ({ category: omit(category, 'grok_pattern') }));

      const result = await runTopCategoriesRequest(catJobId);
      expect(result).to.eql({ total: 21, categories: expectedTopCategories });
    });

    it('should get the correct category', async () => {
      const result = await runGetCategoryRequest(catJobId, '3');
      expect(result.count).to.eql(1);
      expect(result.categories[0]).to.eql(expectedCategory3);
    });

    it('should not find the category ID', async () => {
      await runGetCategoryRequest('no-job', '3', 404);
    });

    it('should not find a category', async () => {
      const result = await runGetCategoryRequest(catJobId, '9999');
      expect(result.count).to.eql(0);
      expect(result.categories.length).to.eql(0);
    });
  });
};
