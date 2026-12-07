/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type SuperTest from 'supertest';
import type { Client } from '@elastic/elasticsearch';
import {
  type GetPrebuiltRulesStatusResponseBody,
  api_detection_engine_prebuilt_rules_GET_PREBUILT_RULES_STATUS_URL as GET_PREBUILT_RULES_STATUS_URL,
} from '@kbn/security-solution-detection-common';
import { refreshSavedObjectIndices } from '../../refresh_index';

/**
 * Helper to retrieve the prebuilt rules status
 *
 * @param supertest The supertest deps
 */
export const getPrebuiltRulesStatus = async (
  es: Client,
  supertest: SuperTest.Agent
): Promise<GetPrebuiltRulesStatusResponseBody> => {
  await refreshSavedObjectIndices(es);

  const response = await supertest
    .get(GET_PREBUILT_RULES_STATUS_URL)
    .set('kbn-xsrf', 'true')
    .set('elastic-api-version', '1')
    .set('x-elastic-internal-origin', 'foo')
    .send()
    .expect(200);

  return response.body;
};
