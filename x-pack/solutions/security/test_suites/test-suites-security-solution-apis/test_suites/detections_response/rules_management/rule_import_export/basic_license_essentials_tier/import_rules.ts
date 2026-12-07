/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';

import { deleteAllRules } from '@kbn/detections-response-ftr-services';
import type { external_api_detection_engine_BaseDefaultableFields as BaseDefaultableFields } from '@kbn/security-solution-detection-common';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';
import { getCustomQueryRuleParams, combineToNdJson } from '../../../utils';

export default ({ getService }: FtrProviderContext): void => {
  const supertest = getService('supertest');
  const detectionsApi = getService('detectionsApi');
  const log = getService('log');

  describe('@ess @serverless @serverlessQA import_rules', () => {
    describe('importing rules with an index', () => {
      afterEach(async () => {
        await deleteAllRules(supertest, log);
      });

      it('should set the response content types to be expected', async () => {
        const ndjson = combineToNdJson(getCustomQueryRuleParams());

        await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect('Content-Type', 'application/json; charset=utf-8')
          .expect(200);
      });

      it('should reject with an error if the file type is not that of a ndjson', async () => {
        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(''), 'rules.txt')
          .expect(400);

        expect(body).toEqual({
          status_code: 400,
          message: 'Invalid file extension .txt',
        });
      });

      it('should report that it imported a simple rule successfully', async () => {
        const ndjson = combineToNdJson(getCustomQueryRuleParams());

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [],
          success: true,
          success_count: 1,
          rules_count: 1,
        });
      });

      it('should be able to read an imported rule back out correctly', async () => {
        const ruleToImport = getCustomQueryRuleParams({ rule_id: 'rule-to-import' });
        const ndjson = combineToNdJson(ruleToImport);

        await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        const { body: importedRule } = await detectionsApi
          .readRule({
            query: { rule_id: 'rule-to-import' },
          })
          .expect(200);

        expect(importedRule).toMatchObject(ruleToImport);
      });

      it('should fail validation when importing a rule with malformed "from" params on the rules', async () => {
        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            from: 'now-3755555555555555.67s',
            interval: '5m',
          })
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body.errors[0].error.message).toBe('from: Failed to parse date-math expression');
      });

      it('should fail validation when importing two rules and one has a malformed "from" params', async () => {
        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'malformed-rule',
            from: 'now-3755555555555555.67s',
            interval: '5m',
          }),
          getCustomQueryRuleParams({
            rule_id: 'good-rule',
          })
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        // should result in one success and a failure message
        expect(body.success_count).toBe(1);
        expect(body.errors[0].error.message).toBe('from: Failed to parse date-math expression');
      });

      it('should be able to import rules with defaultable fields', async () => {
        const defaultableFields: BaseDefaultableFields = {
          max_signals: 100,
          setup: '# some setup markdown',
          related_integrations: [
            { package: 'package-a', version: '^1.2.3' },
            { package: 'package-b', integration: 'integration-b', version: '~1.1.1' },
          ],
          required_fields: [
            { name: '@timestamp', type: 'date' },
            { name: 'my-non-ecs-field', type: 'keyword' },
          ],
        };

        const ruleToImport = getCustomQueryRuleParams({
          ...defaultableFields,
          rule_id: 'rule-1',
        });

        const expectedRule = {
          ...ruleToImport,
          required_fields: [
            { name: '@timestamp', type: 'date', ecs: true },
            { name: 'my-non-ecs-field', type: 'keyword', ecs: false },
          ],
        };

        const ndjson = combineToNdJson(ruleToImport);

        await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        const { body: importedRule } = await detectionsApi
          .readRule({
            query: { rule_id: 'rule-1' },
          })
          .expect(200);

        expect(importedRule).toMatchObject(expectedRule);
      });

      it('should be able to import two rules', async () => {
        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            name: 'Imported rule 1',
          }),
          getCustomQueryRuleParams({
            rule_id: 'rule-2',
            name: 'Imported rule 2',
          })
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [],
          success: true,
          success_count: 2,
          rules_count: 2,
        });

        const { body: found } = await detectionsApi
          .findRules({
            query: { page: 1, per_page: 10 },
          })
          .expect(200);

        expect(found.total).toBe(2);
        expect(found.data.map((rule: { rule_id: string }) => rule.rule_id).sort()).toEqual([
          'rule-1',
          'rule-2',
        ]);
      });

      // import is very slow in 7.10+ due to the alerts client find api
      // when importing 100 rules it takes about 30 seconds for this
      // test to complete so at 10 rules completing in about 10 seconds
      // I figured this is enough to make sure the import route is doing its job.
      it('should be able to import 10 rules', async () => {
        const ndjson = combineToNdJson(
          ...new Array(10).fill(0).map((_, i) =>
            getCustomQueryRuleParams({
              rule_id: `rule-${i}`,
            })
          )
        );
        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [],
          success: true,
          success_count: 10,
          rules_count: 10,
        });

        const { body: found } = await detectionsApi
          .findRules({
            query: { page: 1, per_page: 1 },
          })
          .expect(200);

        expect(found.total).toBe(10);
      });

      // uncomment the below test once we speed up the alerts client find api
      // in another PR.
      // it('should be able to import 10000 rules', async () => {
      //   const ruleIds = new Array(10000).fill(undefined).map((_, index) => `rule-${index}`);
      //   const { body } = await supertest
      //     .post(DETECTION_ENGINE_RULES_IMPORT_URL)
      //     .set('kbn-xsrf', 'true')
      //     .attach('file', getSimpleRuleAsNdjson(ruleIds, false), 'rules.ndjson')
      //     .expect(200);

      //   expect(body).to.eql({
      //     errors: [],
      //     success: true,
      //     success_count: 10000,
      //   });
      // });

      it('should NOT be able to import more than 10,000 rules', async () => {
        const ndjson = combineToNdJson(
          ...new Array(10001).fill(0).map((_, i) =>
            getCustomQueryRuleParams({
              rule_id: `rule-${i}`,
            })
          )
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(500);

        expect(body).toEqual({
          status_code: 500,
          message: "Can't import more than 10000 rules",
        });
      });

      it('should report a conflict if there is an attempt to import two rules with the same rule_id', async () => {
        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            name: 'First in file',
          }),
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            name: 'Last in file',
          })
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [
            {
              error: {
                message: 'More than one rule with rule-id: "rule-1" found',
                status_code: 400,
              },
              rule_id: 'rule-1',
            },
          ],
          success: false,
          success_count: 1,
          rules_count: 2,
        });

        // In-file duplicate still creates exactly one rule; last entry wins.
        const { body: found } = await detectionsApi
          .findRules({
            query: {
              page: 1,
              per_page: 10,
              filter: 'alert.attributes.params.ruleId: "rule-1"',
            },
          })
          .expect(200);

        expect(found.total).toBe(1);
        expect(found.data[0].name).toBe('Last in file');
      });

      it('should report a conflict if there is an attempt to import two rules with the same rule_id and overwrite is set to true', async () => {
        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            name: 'First in file',
          }),
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            name: 'Last in file',
          })
        );

        const { body } = await detectionsApi
          .importRules({ query: { overwrite: true } })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [
            {
              error: {
                message: 'More than one rule with rule-id: "rule-1" found',
                status_code: 400,
              },
              rule_id: 'rule-1',
            },
          ],
          success: false,
          success_count: 1,
          rules_count: 2,
          rules_summary: { created: 1, updated: 0, skipped: 0, failed: 1 },
        });

        // In-file duplicate still creates exactly one rule; last entry wins.
        const { body: found } = await detectionsApi
          .findRules({
            query: {
              page: 1,
              per_page: 10,
              filter: 'alert.attributes.params.ruleId: "rule-1"',
            },
          })
          .expect(200);

        expect(found.total).toBe(1);
        expect(found.data[0].name).toBe('Last in file');
      });

      it('should report a conflict if there is an attempt to import a rule with a rule_id that already exists', async () => {
        const existingRule = getCustomQueryRuleParams({
          rule_id: 'rule-1',
          name: 'Already exists',
        });

        await detectionsApi.createRule({ body: existingRule });

        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            name: 'Should not overwrite',
          })
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [
            {
              error: {
                message: 'Rule with this rule_id already exists',
                status_code: 409,
              },
              rule_id: 'rule-1',
            },
          ],
          success: false,
          rules_count: 1,
          success_count: 0,
        });

        const { body: persisted } = await detectionsApi
          .readRule({ query: { rule_id: 'rule-1' } })
          .expect(200);

        expect(persisted).toMatchObject(existingRule);
      });

      it('should NOT report a conflict if there is an attempt to import a rule with a rule_id that already exists and overwrite is set to true', async () => {
        const ruleToImport = getCustomQueryRuleParams({
          rule_id: 'rule-1',
        });

        await detectionsApi.createRule({ body: ruleToImport });

        const ndjson = combineToNdJson(ruleToImport);

        const { body } = await detectionsApi
          .importRules({ query: { overwrite: true } })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [],
          success: true,
          success_count: 1,
          rules_count: 1,
        });
      });

      it('should overwrite an existing rule if overwrite is set to true', async () => {
        const ruleToImport = getCustomQueryRuleParams({
          rule_id: 'rule-to-overwrite',
        });

        await detectionsApi.createRule({ body: ruleToImport });

        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'rule-to-overwrite',
            name: 'some other name',
          })
        );

        await detectionsApi
          .importRules({ query: { overwrite: true } })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        const { body: importedRule } = await detectionsApi
          .readRule({
            query: { rule_id: 'rule-to-overwrite' },
          })
          .expect(200);

        expect(importedRule).toMatchObject({
          name: 'some other name',
        });
      });

      it('should bump a revision when overwriting a rule', async () => {
        const ruleToImport = getCustomQueryRuleParams({
          rule_id: 'rule-to-overwrite',
        });

        await detectionsApi.createRule({ body: ruleToImport });

        const { body: ruleBeforeOverwriting } = await detectionsApi
          .readRule({
            query: { rule_id: 'rule-to-overwrite' },
          })
          .expect(200);

        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'rule-to-overwrite',
            name: 'some other name',
          })
        );

        await detectionsApi
          .importRules({ query: { overwrite: true } })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        const { body: ruleAfterOverwriting } = await detectionsApi
          .readRule({
            query: { rule_id: 'rule-to-overwrite' },
          })
          .expect(200);

        expect(ruleBeforeOverwriting).toMatchObject({
          revision: 0,
        });
        expect(ruleAfterOverwriting).toMatchObject({
          revision: 1,
        });
      });

      it('should report a conflict if there is an attempt to import a rule with a rule_id that already exists, but still have some successes with other rules', async () => {
        const existingRule = getCustomQueryRuleParams({
          rule_id: 'existing-rule',
          name: 'Existing conflict',
        });
        const createdOne = getCustomQueryRuleParams({
          rule_id: 'non-existing-rule-1',
          name: 'Created one',
        });
        const createdTwo = getCustomQueryRuleParams({
          rule_id: 'non-existing-rule-2',
          name: 'Created two',
        });

        await detectionsApi.createRule({ body: existingRule });

        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'existing-rule',
            name: 'Should not overwrite',
          }),
          createdOne,
          createdTwo
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [
            {
              error: {
                message: 'Rule with this rule_id already exists',
                status_code: 409,
              },
              rule_id: 'existing-rule',
            },
          ],
          success: false,
          success_count: 2,
          rules_count: 3,
        });

        const { body: conflicted } = await detectionsApi
          .readRule({ query: { rule_id: 'existing-rule' } })
          .expect(200);
        const { body: rule1 } = await detectionsApi
          .readRule({ query: { rule_id: 'non-existing-rule-1' } })
          .expect(200);
        const { body: rule2 } = await detectionsApi
          .readRule({ query: { rule_id: 'non-existing-rule-2' } })
          .expect(200);

        expect(conflicted).toMatchObject(existingRule);
        expect(rule1).toMatchObject(createdOne);
        expect(rule2).toMatchObject(createdTwo);
      });

      it('should report a mix of conflicts and a mix of successes', async () => {
        const existingRule1 = getCustomQueryRuleParams({
          rule_id: 'existing-rule-1',
          name: 'Existing one',
        });
        const existingRule2 = getCustomQueryRuleParams({
          rule_id: 'existing-rule-2',
          name: 'Existing two',
        });
        const created = getCustomQueryRuleParams({
          rule_id: 'non-existing-rule',
          name: 'Created by import',
        });

        await detectionsApi.createRule({ body: existingRule1 });
        await detectionsApi.createRule({ body: existingRule2 });

        const ndjson = combineToNdJson(
          getCustomQueryRuleParams({
            rule_id: 'existing-rule-1',
            name: 'Should not overwrite one',
          }),
          getCustomQueryRuleParams({
            rule_id: 'existing-rule-2',
            name: 'Should not overwrite two',
          }),
          created
        );

        const { body } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(body).toMatchObject({
          errors: [
            {
              error: {
                message: 'Rule with this rule_id already exists',
                status_code: 409,
              },
              rule_id: 'existing-rule-1',
            },
            {
              error: {
                message: 'Rule with this rule_id already exists',
                status_code: 409,
              },
              rule_id: 'existing-rule-2',
            },
          ],
          success: false,
          success_count: 1,
          rules_count: 3,
        });

        const { body: rule1 } = await detectionsApi
          .readRule({ query: { rule_id: 'existing-rule-1' } })
          .expect(200);
        const { body: rule2 } = await detectionsApi
          .readRule({ query: { rule_id: 'existing-rule-2' } })
          .expect(200);
        const { body: rule3 } = await detectionsApi
          .readRule({ query: { rule_id: 'non-existing-rule' } })
          .expect(200);

        expect(rule1).toMatchObject(existingRule1);
        expect(rule2).toMatchObject(existingRule2);
        expect(rule3).toMatchObject(created);
      });

      it('should be able to correctly read back a mixed import of different rules even if some cause conflicts', async () => {
        const existingRule1 = getCustomQueryRuleParams({
          rule_id: 'existing-rule-1',
          name: 'Existing one',
        });
        const existingRule2 = getCustomQueryRuleParams({
          rule_id: 'existing-rule-2',
          name: 'Existing two',
        });
        const ruleToImportSuccessfully = getCustomQueryRuleParams({
          rule_id: 'non-existing-rule',
          name: 'Created by import',
        });

        await detectionsApi.createRule({ body: existingRule1 });
        await detectionsApi.createRule({ body: existingRule2 });

        const ndjson = combineToNdJson(existingRule1, existingRule2, ruleToImportSuccessfully);

        const { body: importResponse } = await detectionsApi
          .importRules({ query: {} })
          .attach('file', Buffer.from(ndjson), 'rules.ndjson')
          .expect(200);

        expect(importResponse).toMatchObject({
          success: false,
          success_count: 1,
          rules_count: 3,
          errors: [
            {
              error: {
                message: 'Rule with this rule_id already exists',
                status_code: 409,
              },
              rule_id: 'existing-rule-1',
            },
            {
              error: {
                message: 'Rule with this rule_id already exists',
                status_code: 409,
              },
              rule_id: 'existing-rule-2',
            },
          ],
        });

        const { body: rule1 } = await detectionsApi
          .readRule({
            query: { rule_id: 'existing-rule-1' },
          })
          .expect(200);

        const { body: rule2 } = await detectionsApi
          .readRule({
            query: { rule_id: 'existing-rule-2' },
          })
          .expect(200);

        const { body: rule3 } = await detectionsApi
          .readRule({
            query: { rule_id: 'non-existing-rule' },
          })
          .expect(200);

        expect(rule1).toMatchObject(existingRule1);
        expect(rule2).toMatchObject(existingRule2);
        expect(rule3).toMatchObject(ruleToImportSuccessfully);
      });
    });
  });
};
