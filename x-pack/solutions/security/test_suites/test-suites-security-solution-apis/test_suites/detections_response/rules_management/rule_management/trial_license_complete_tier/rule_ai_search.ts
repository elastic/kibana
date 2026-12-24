/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import {
  ELASTIC_HTTP_VERSION_HEADER,
  X_ELASTIC_INTERNAL_ORIGIN_REQUEST,
} from '@kbn/core-http-common';
import {
  RULE_AI_SEARCH_DISABLE_URL,
  RULE_AI_SEARCH_ENABLE_URL,
  RULE_AI_SEARCH_STATUS_URL,
} from '@kbn/security-solution-plugin/common/api/detection_engine/rule_management';
import { RULES_FEATURE_ID } from '@kbn/security-solution-plugin/common/constants';
import { deleteAllRules } from '@kbn/detections-response-ftr-services';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';
import {
  createHistoricalPrebuiltRuleAssetSavedObjects,
  createRuleAssetSavedObject,
  deleteAllPrebuiltRuleAssets,
  installPrebuiltRules,
} from '../../../utils';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const log = getService('log');
  const detectionsApi = getService('detectionsApi');
  const utils = getService('securitySolutionUtils');

  describe('@ess @serverless @skipInServerlessMKI rules AI search without models', () => {
    after(async () => {
      await deleteAllRules(supertest, log);
      await deleteAllPrebuiltRuleAssets(es, log);
    });

    it('says AI search is off, with the reason models_missing', async () => {
      const { body } = await detectionsApi.getRuleAiSearchStatus().expect(200);

      expect(body).toEqual({
        unavailable_reason: 'models_missing',
        enabled: false,
        first_sync_complete: false,
        first_sync_failed: false,
        sync_in_progress: false,
        failed_rules: [],
      });
    });

    it('does not turn AI search on, gives the reason, and creates no task', async () => {
      const { body } = await detectionsApi.enableRuleAiSearch().expect(503);

      expect(body).toEqual({
        message: 'AI search is not available: models_missing',
        status_code: 503,
        reason: 'unavailable',
      });
      const { body: status } = await detectionsApi.getRuleAiSearchStatus().expect(200);
      expect(status.enabled).toBe(false);
    });

    it('turns AI search off when it is already off', async () => {
      const { status, body } = await detectionsApi.disableRuleAiSearch();

      expect({ status, body }).toEqual({ status: 200, body: {} });
    });

    it('gives the unavailable error for a rules search with mode ai', async () => {
      const { body } = await detectionsApi
        .searchRules({
          body: { page: 1, per_page: 20, search: { term: 'credential access', mode: 'ai' } },
        })
        .expect(503);

      expect(body).toMatchObject({ status_code: 503, reason: 'unavailable' });
    });

    it('gives the unavailable error for an AI search in the installation review', async () => {
      const { body } = await detectionsApi
        .reviewRuleInstallation({ body: { search: { term: 'credential access', mode: 'ai' } } })
        .expect(503);

      expect(body).toMatchObject({ status_code: 503, reason: 'unavailable' });
    });

    it('gives the unavailable error for an AI search in the upgrade review', async () => {
      const ruleId = 'ai-search-upgrade-review';
      await createHistoricalPrebuiltRuleAssetSavedObjects(es, [
        createRuleAssetSavedObject({ rule_id: ruleId, version: 1 }),
      ]);
      await installPrebuiltRules(es, supertest);
      await createHistoricalPrebuiltRuleAssetSavedObjects(es, [
        createRuleAssetSavedObject({ rule_id: ruleId, version: 2 }),
      ]);

      const { body } = await detectionsApi
        .reviewRuleUpgrade({ body: { search: { term: 'credential access', mode: 'ai' } } })
        .expect(503);

      expect(body).toMatchObject({ status_code: 503, reason: 'unavailable' });
    });

    describe('for a user with read-only rule privileges', () => {
      after(async () => {
        await utils.cleanUpCustomRoles();
      });

      it('lets the user read the status but rejects both changes', async () => {
        const rulesReader = await utils.createSuperTestWithCustomRole({
          name: 'rule_ai_search_rules_read',
          privileges: {
            elasticsearch: {},
            kibana: [{ base: [], feature: { [RULES_FEATURE_ID]: ['read'] }, spaces: ['*'] }],
          },
        });

        await rulesReader
          .get(RULE_AI_SEARCH_STATUS_URL)
          .set(ELASTIC_HTTP_VERSION_HEADER, '1')
          .set(X_ELASTIC_INTERNAL_ORIGIN_REQUEST, 'kibana')
          .expect(200);

        for (const url of [RULE_AI_SEARCH_ENABLE_URL, RULE_AI_SEARCH_DISABLE_URL]) {
          await rulesReader
            .post(url)
            .set('kbn-xsrf', 'true')
            .set(ELASTIC_HTTP_VERSION_HEADER, '1')
            .set(X_ELASTIC_INTERNAL_ORIGIN_REQUEST, 'kibana')
            .expect(403);
        }
      });
    });
  });
};
