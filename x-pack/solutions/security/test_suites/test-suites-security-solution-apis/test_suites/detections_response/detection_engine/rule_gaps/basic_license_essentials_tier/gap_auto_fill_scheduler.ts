/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import { ELASTIC_HTTP_VERSION_HEADER } from '@kbn/core-http-common';
import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '@kbn/security-solution-plugin/common/constants';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';

const API_VERSION = '2023-10-31';

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertest');

  describe('@ess @serverless gap auto fill scheduler - basic license / essentials tier', function () {
    this.tags('skipFIPS');

    it('rejects GET with 403', async () => {
      const { body } = await supertest
        .get(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL)
        .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION)
        .expect(403);

      expect(body.status_code).toEqual(403);
      expect(body.message).toMatch(/Gap auto fill scheduler/);
    });

    it('rejects PUT with 403', async () => {
      await supertest
        .put(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL)
        .set('kbn-xsrf', 'true')
        .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION)
        .send({ enabled: true })
        .expect(403);
    });

    it('rejects DELETE with 403', async () => {
      await supertest
        .delete(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL)
        .set('kbn-xsrf', 'true')
        .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION)
        .expect(403);
    });
  });
};
