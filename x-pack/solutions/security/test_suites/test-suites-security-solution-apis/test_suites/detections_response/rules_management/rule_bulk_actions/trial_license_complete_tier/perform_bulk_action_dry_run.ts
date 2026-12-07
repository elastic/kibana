/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import expect from 'expect';

import { ROLES } from '@kbn/security-solution-plugin/common/test';
import moment from 'moment';
import {
  createRule,
  createAlertsIndex,
  deleteAllRules,
  deleteAllAlerts,
} from '@kbn/detections-response-ftr-services';
import {
  api_detection_engine_rule_management_BulkActionTypeEnum as BulkActionTypeEnum,
  BulkActionEditTypeEnum,
} from '@kbn/security-solution-detection-common';
import {
  getCustomQueryRuleParams,
  getSimpleMlRule,
  getSimpleRule,
  getThresholdRuleForAlertTesting,
} from '../../../utils';
import { createUserAndRole, deleteUserAndRole } from '../../../../../config/services/common';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';

export default ({ getService }: FtrProviderContext): void => {
  const supertest = getService('supertest');
  const detectionsApi = getService('detectionsApi');
  const log = getService('log');
  const es = getService('es');

  describe('@ess @serverless @skipInServerlessMKI perform_bulk_action dry_run', () => {
    beforeEach(async () => {
      await createAlertsIndex(supertest, log);
    });

    afterEach(async () => {
      await deleteAllAlerts(supertest, log, es);
      await deleteAllRules(supertest, log);
    });

    it('should not support export action', async () => {
      await createRule(supertest, log, getSimpleRule());

      const { body } = await detectionsApi
        .performRulesBulkAction({
          query: { dry_run: true },
          body: { action: BulkActionTypeEnum.export },
        })
        .expect(400);

      expect(body).toEqual({
        message: "Export action doesn't support dry_run mode",
        status_code: 400,
      });
    });

    it('should handle delete action', async () => {
      const ruleId = 'ruleId';
      const testRule = getSimpleRule(ruleId);
      await createRule(supertest, log, testRule);

      const { body } = await detectionsApi
        .performRulesBulkAction({
          query: { dry_run: true },
          body: { action: BulkActionTypeEnum.delete },
        })
        .expect(200);

      expect(body.attributes.summary).toEqual({ failed: 0, skipped: 0, succeeded: 1, total: 1 });
      // dry_run mode shouldn't return any rules in results
      expect(body.attributes.results).toEqual({
        updated: [],
        skipped: [],
        created: [],
        deleted: [],
      });

      // Check that rule wasn't deleted
      await detectionsApi.readRule({ query: { rule_id: ruleId } }).expect(200);
    });

    it('should handle enable action', async () => {
      const ruleId = 'ruleId';
      await createRule(supertest, log, getSimpleRule(ruleId));

      const { body } = await detectionsApi
        .performRulesBulkAction({
          query: { dry_run: true },
          body: { action: BulkActionTypeEnum.enable },
        })
        .expect(200);

      expect(body.attributes.summary).toEqual({ failed: 0, skipped: 0, succeeded: 1, total: 1 });
      // dry_run mode shouldn't return any rules in results
      expect(body.attributes.results).toEqual({
        updated: [],
        skipped: [],
        created: [],
        deleted: [],
      });

      // Check that the updates have not been persisted
      const { body: ruleBody } = await detectionsApi
        .readRule({ query: { rule_id: ruleId } })
        .expect(200);
      expect(ruleBody.enabled).toBe(false);
    });

    it('should handle disable action', async () => {
      const ruleId = 'ruleId';
      await createRule(supertest, log, getSimpleRule(ruleId, true));

      const { body } = await detectionsApi
        .performRulesBulkAction({
          query: { dry_run: true },
          body: { action: BulkActionTypeEnum.disable },
        })
        .expect(200);

      expect(body.attributes.summary).toEqual({ failed: 0, skipped: 0, succeeded: 1, total: 1 });
      // dry_run mode shouldn't return any rules in results
      expect(body.attributes.results).toEqual({
        updated: [],
        skipped: [],
        created: [],
        deleted: [],
      });

      // Check that the updates have not been persisted
      const { body: ruleBody } = await detectionsApi
        .readRule({ query: { rule_id: ruleId } })
        .expect(200);
      expect(ruleBody.enabled).toBe(true);
    });

    it('should handle duplicate action', async () => {
      const ruleId = 'ruleId';
      const ruleToDuplicate = getSimpleRule(ruleId);
      await createRule(supertest, log, ruleToDuplicate);

      const { body } = await detectionsApi
        .performRulesBulkAction({
          query: { dry_run: true },
          body: { action: BulkActionTypeEnum.disable },
        })
        .expect(200);

      expect(body.attributes.summary).toEqual({ failed: 0, skipped: 0, succeeded: 1, total: 1 });
      // dry_run mode shouldn't return any rules in results
      expect(body.attributes.results).toEqual({
        updated: [],
        skipped: [],
        created: [],
        deleted: [],
      });

      // Check that the rule wasn't duplicated
      const { body: rulesResponse } = await detectionsApi.findRules({ query: {} }).expect(200);

      expect(rulesResponse.total).toBe(1);
    });

    describe('edit action', () => {
      it('should handle edit action', async () => {
        const ruleId = 'ruleId';
        const tags = ['tag1', 'tag2'];
        await createRule(supertest, log, { ...getSimpleRule(ruleId), tags });

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              action: BulkActionTypeEnum.edit,
              [BulkActionTypeEnum.edit]: [
                {
                  type: BulkActionEditTypeEnum.set_tags,
                  value: ['reset-tag'],
                },
              ],
            },
          })
          .expect(200);

        expect(body.attributes.summary).toEqual({ failed: 0, skipped: 0, succeeded: 1, total: 1 });
        // dry_run mode shouldn't return any rules in results
        expect(body.attributes.results).toEqual({
          updated: [],
          skipped: [],
          created: [],
          deleted: [],
        });

        // Check that the updates have not been persisted
        const { body: ruleBody } = await detectionsApi
          .readRule({ query: { rule_id: ruleId } })
          .expect(200);
        expect(ruleBody.tags).toEqual(tags);
      });

      describe('validate updating index pattern for machine learning rule', () => {
        const actions = [
          BulkActionEditTypeEnum.add_index_patterns,
          BulkActionEditTypeEnum.set_index_patterns,
          BulkActionEditTypeEnum.delete_index_patterns,
        ];

        actions.forEach((editAction) => {
          it(`should return error if ${editAction} action is applied to machine learning rule`, async () => {
            const mlRule = await createRule(supertest, log, getSimpleMlRule());

            const { body } = await detectionsApi
              .performRulesBulkAction({
                query: { dry_run: true },
                body: {
                  ids: [mlRule.id],
                  action: BulkActionTypeEnum.edit,
                  [BulkActionTypeEnum.edit]: [{ type: editAction, value: [] }],
                },
              })
              .expect(500);

            expect(body.attributes.summary).toEqual({
              failed: 1,
              skipped: 0,
              succeeded: 0,
              total: 1,
            });
            expect(body.attributes.results).toEqual({
              updated: [],
              skipped: [],
              created: [],
              deleted: [],
            });

            expect(body.attributes.errors).toHaveLength(1);
            expect(body.attributes.errors[0]).toEqual({
              err_code: 'MACHINE_LEARNING_INDEX_PATTERN',
              message: "Machine learning rule doesn't have index patterns",
              status_code: 500,
              rules: [
                {
                  id: mlRule.id,
                  name: mlRule.name,
                },
              ],
            });
          });
        });
      });
    });

    describe('@skipInServerless @skipInServerlessMKI schedule manual rule run action', () => {
      it('should return all existing and enabled rules as succeeded', async () => {
        const intervalInMinutes = 25;
        const interval = `${intervalInMinutes}m`;
        const createdRule1 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            enabled: true,
            interval,
          })
        );
        const createdRule2 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-2',
            enabled: true,
            interval,
          })
        );

        const endDate = moment();
        const startDate = endDate.clone().subtract(1, 'h');

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule1.id, createdRule2.id],
              action: BulkActionTypeEnum.run,
              [BulkActionTypeEnum.run]: {
                start_date: startDate.toISOString(),
                end_date: endDate.toISOString(),
              },
            },
          })
          .expect(200);

        expect(body.attributes.summary).toEqual({
          failed: 0,
          skipped: 0,
          succeeded: 2,
          total: 2,
        });
        expect(body.attributes.errors).toBeUndefined();
      });

      it('should return 500 error if some rules do not exist', async () => {
        const intervalInMinutes = 25;
        const interval = `${intervalInMinutes}m`;
        const createdRule1 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            enabled: true,
            interval,
          })
        );

        const endDate = moment();
        const startDate = endDate.clone().subtract(1, 'h');

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule1.id, 'rule-2'],
              action: BulkActionTypeEnum.run,
              [BulkActionTypeEnum.run]: {
                start_date: startDate.toISOString(),
                end_date: endDate.toISOString(),
              },
            },
          })
          .expect(500);

        expect(body.attributes.summary).toEqual({
          failed: 1,
          skipped: 0,
          succeeded: 1,
          total: 2,
        });

        expect(body.attributes.errors).toHaveLength(1);
        expect(body.attributes.errors[0]).toEqual({
          message: 'Rule not found',
          status_code: 500,
          rules: [
            {
              id: 'rule-2',
            },
          ],
        });
      });

      it('should return 500 error if some rules are disabled', async () => {
        const intervalInMinutes = 25;
        const interval = `${intervalInMinutes}m`;
        const createdRule1 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            enabled: false,
            interval,
          })
        );
        const createdRule2 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-2',
            enabled: true,
            interval,
          })
        );

        const endDate = moment();
        const startDate = endDate.clone().subtract(1, 'h');

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule1.id, createdRule2.id],
              action: BulkActionTypeEnum.run,
              [BulkActionTypeEnum.run]: {
                start_date: startDate.toISOString(),
                end_date: endDate.toISOString(),
              },
            },
          })
          .expect(500);

        expect(body.attributes.summary).toEqual({
          failed: 1,
          skipped: 0,
          succeeded: 1,
          total: 2,
        });

        expect(body.attributes.errors).toHaveLength(1);
        expect(body.attributes.errors[0]).toEqual({
          err_code: 'MANUAL_RULE_RUN_DISABLED_RULE',
          message: 'Cannot schedule manual rule run for a disabled rule',
          status_code: 500,
          rules: [
            {
              id: createdRule1.id,
              name: createdRule1.name,
            },
          ],
        });
      });
    });

    describe('@skipInServerless @skipInServerlessMKI schedule bulk gap filling action', () => {
      it('should return all existing and enabled rules as succeeded', async () => {
        const intervalInMinutes = 25;
        const interval = `${intervalInMinutes}m`;
        const createdRule1 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            enabled: true,
            interval,
          })
        );
        const createdRule2 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-2',
            enabled: true,
            interval,
          })
        );

        const endDate = moment();
        const startDate = endDate.clone().subtract(1, 'h');

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule1.id, createdRule2.id],
              action: BulkActionTypeEnum.fill_gaps,
              [BulkActionTypeEnum.fill_gaps]: {
                start_date: startDate.toISOString(),
                end_date: endDate.toISOString(),
              },
            },
          })
          .expect(200);

        expect(body.attributes.summary).toEqual({
          failed: 0,
          skipped: 0,
          succeeded: 2,
          total: 2,
        });
        expect(body.attributes.errors).toBeUndefined();
      });

      it('should return 500 error if some rules do not exist', async () => {
        const intervalInMinutes = 25;
        const interval = `${intervalInMinutes}m`;
        const createdRule1 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            enabled: true,
            interval,
          })
        );

        const endDate = moment();
        const startDate = endDate.clone().subtract(1, 'h');

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule1.id, 'rule-2'],
              action: BulkActionTypeEnum.fill_gaps,
              [BulkActionTypeEnum.fill_gaps]: {
                start_date: startDate.toISOString(),
                end_date: endDate.toISOString(),
              },
            },
          })
          .expect(500);

        expect(body.attributes.summary).toEqual({
          failed: 1,
          skipped: 0,
          succeeded: 1,
          total: 2,
        });

        expect(body.attributes.errors).toHaveLength(1);
        expect(body.attributes.errors[0]).toEqual({
          message: 'Rule not found',
          status_code: 500,
          rules: [
            {
              id: 'rule-2',
            },
          ],
        });
      });

      it('should return 500 error if some rules are disabled', async () => {
        const intervalInMinutes = 25;
        const interval = `${intervalInMinutes}m`;
        const createdRule1 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
            enabled: false,
            interval,
          })
        );
        const createdRule2 = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-2',
            enabled: true,
            interval,
          })
        );

        const endDate = moment();
        const startDate = endDate.clone().subtract(1, 'h');

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule1.id, createdRule2.id],
              action: BulkActionTypeEnum.fill_gaps,
              [BulkActionTypeEnum.fill_gaps]: {
                start_date: startDate.toISOString(),
                end_date: endDate.toISOString(),
              },
            },
          })
          .expect(500);

        expect(body.attributes.summary).toEqual({
          failed: 1,
          skipped: 0,
          succeeded: 1,
          total: 2,
        });

        expect(body.attributes.errors).toHaveLength(1);
        expect(body.attributes.errors[0]).toEqual({
          err_code: 'RULE_FILL_GAPS_DISABLED_RULE',
          message: 'Cannot bulk fill gaps for a disabled rule',
          status_code: 500,
          rules: [
            {
              id: createdRule1.id,
              name: createdRule1.name,
            },
          ],
        });
      });
    });

    // skips serverless MKI due to feature flag
    describe('@skipInServerlessMKI alert suppression', () => {
      it('should return error when attempting to apply set_alert_suppression bulk action to a threshold rule', async () => {
        const createdRule = await createRule(
          supertest,
          log,
          getThresholdRuleForAlertTesting(['*'], 'ruleId')
        );

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule.id],
              action: BulkActionTypeEnum.edit,
              [BulkActionTypeEnum.edit]: [
                {
                  type: BulkActionEditTypeEnum.set_alert_suppression,
                  value: { group_by: ['host.name'], duration: { value: 5, unit: 'm' as const } },
                },
              ],
            },
          })
          .expect(500);

        expect(body.attributes.summary).toEqual({
          failed: 1,
          skipped: 0,
          succeeded: 0,
          total: 1,
        });

        expect(body.attributes.errors).toHaveLength(1);
        expect(body.attributes.errors[0]).toEqual({
          err_code: 'THRESHOLD_RULE_TYPE_IN_SUPPRESSION',
          message:
            "Threshold rule doesn't support this action. Use 'set_alert_suppression_for_threshold' action instead",
          rules: [
            {
              id: createdRule.id,
              name: createdRule.name,
            },
          ],
          status_code: 500,
        });
      });

      it('should return error when attempting to apply set_alert_suppression_for_threshold bulk action to a non-threshold rule', async () => {
        const createdRule = await createRule(
          supertest,
          log,
          getCustomQueryRuleParams({
            rule_id: 'rule-1',
          })
        );

        const { body } = await detectionsApi
          .performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule.id],
              action: BulkActionTypeEnum.edit,
              [BulkActionTypeEnum.edit]: [
                {
                  type: BulkActionEditTypeEnum.set_alert_suppression_for_threshold,
                  value: { duration: { value: 5, unit: 'm' as const } },
                },
              ],
            },
          })
          .expect(500);

        expect(body.attributes.summary).toEqual({
          failed: 1,
          skipped: 0,
          succeeded: 0,
          total: 1,
        });

        expect(body.attributes.errors).toHaveLength(1);
        expect(body.attributes.errors[0]).toEqual({
          err_code: 'UNSUPPORTED_RULE_IN_SUPPRESSION_FOR_THRESHOLD',
          message:
            "Rule type doesn't support this action. Use 'set_alert_suppression' action instead.",
          rules: [
            {
              id: createdRule.id,
              name: createdRule.name,
            },
          ],
          status_code: 500,
        });
      });
    });

    describe('RBAC', () => {
      describe('@skipInServerless with rules_read_custom_highlighted_fields_all user role', () => {
        const role = ROLES.rules_read_custom_highlighted_fields_all;

        beforeEach(async () => {
          await createUserAndRole(getService, role);
        });

        afterEach(async () => {
          await deleteUserAndRole(getService, role);
        });

        it('should allow dry run bulk setting investigation_fields', async () => {
          const ruleId = 'ruleId';
          const createdRule = await createRule(
            supertest,
            log,
            getCustomQueryRuleParams({ rule_id: ruleId })
          );

          const restrictedUser = { username: role, password: 'changeme' };
          const restrictedApis = detectionsApi.withUser(restrictedUser);

          const { body } = await restrictedApis.performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule.id],
              action: BulkActionTypeEnum.edit,
              [BulkActionTypeEnum.edit]: [
                {
                  type: BulkActionEditTypeEnum.set_investigation_fields,
                  value: { field_names: ['host.name', 'user.name'] },
                },
              ],
            },
          });

          expect(body.attributes.summary).toEqual({
            failed: 0,
            skipped: 0,
            succeeded: 1,
            total: 1,
          });
        });

        it('should allow dry run bulk adding investigation_fields', async () => {
          const ruleId = 'ruleId';
          const createdRule = await createRule(supertest, log, {
            ...getSimpleRule(ruleId),
            investigation_fields: { field_names: ['host.name'] },
          });

          const restrictedUser = { username: role, password: 'changeme' };
          const restrictedApis = detectionsApi.withUser(restrictedUser);

          const { body } = await restrictedApis.performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule.id],
              action: BulkActionTypeEnum.edit,
              [BulkActionTypeEnum.edit]: [
                {
                  type: BulkActionEditTypeEnum.add_investigation_fields,
                  value: { field_names: ['user.name'] },
                },
              ],
            },
          });

          expect(body.attributes.summary).toEqual({
            failed: 0,
            skipped: 0,
            succeeded: 1,
            total: 1,
          });
        });

        it('should allow dry run bulk deleting investigation_fields', async () => {
          const ruleId = 'ruleId';
          const createdRule = await createRule(supertest, log, {
            ...getSimpleRule(ruleId),
            investigation_fields: { field_names: ['host.name', 'user.name'] },
          });

          const restrictedUser = { username: role, password: 'changeme' };
          const restrictedApis = detectionsApi.withUser(restrictedUser);

          const { body } = await restrictedApis.performRulesBulkAction({
            query: { dry_run: true },
            body: {
              ids: [createdRule.id],
              action: BulkActionTypeEnum.edit,
              [BulkActionTypeEnum.edit]: [
                {
                  type: BulkActionEditTypeEnum.delete_investigation_fields,
                  value: { field_names: ['user.name'] },
                },
              ],
            },
          });

          expect(body.attributes.summary).toEqual({
            failed: 0,
            skipped: 0,
            succeeded: 1,
            total: 1,
          });
        });
      });

      describe('@skipInServerless without rules_read_custom_highlighted_fields_all user role', () => {
        const role = ROLES.rules_read_investigation_guide_all;

        beforeEach(async () => {
          await createUserAndRole(getService, role);
        });

        afterEach(async () => {
          await deleteUserAndRole(getService, role);
        });

        it('should fail dry run bulk setting investigation_fields', async () => {
          const ruleId = 'ruleId';
          const createdRule = await createRule(
            supertest,
            log,
            getCustomQueryRuleParams({ rule_id: ruleId })
          );

          const restrictedUser = { username: role, password: 'changeme' };
          const restrictedApis = detectionsApi.withUser(restrictedUser);

          const { body } = await restrictedApis
            .performRulesBulkAction({
              query: { dry_run: true },
              body: {
                ids: [createdRule.id],
                action: BulkActionTypeEnum.edit,
                [BulkActionTypeEnum.edit]: [
                  {
                    type: BulkActionEditTypeEnum.set_investigation_fields,
                    value: { field_names: ['host.name', 'user.name'] },
                  },
                ],
              },
            })
            .expect(500);

          expect(body.attributes.summary).toEqual({
            failed: 1,
            skipped: 0,
            succeeded: 0,
            total: 1,
          });
          expect(body.attributes.errors[0]).toEqual({
            err_code: 'USER_INSUFFICIENT_RULE_PRIVILEGES',
            message: 'User does not have permission to edit custom highlighted fields',
            status_code: 500,
            rules: [
              {
                id: createdRule.id,
                name: createdRule.name,
              },
            ],
          });
        });

        it('should fail dry run bulk adding investigation_fields', async () => {
          const ruleId = 'ruleId';
          const createdRule = await createRule(supertest, log, {
            ...getSimpleRule(ruleId),
            investigation_fields: { field_names: ['host.name'] },
          });

          const restrictedUser = { username: role, password: 'changeme' };
          const restrictedApis = detectionsApi.withUser(restrictedUser);

          const { body } = await restrictedApis
            .performRulesBulkAction({
              query: { dry_run: true },
              body: {
                ids: [createdRule.id],
                action: BulkActionTypeEnum.edit,
                [BulkActionTypeEnum.edit]: [
                  {
                    type: BulkActionEditTypeEnum.add_investigation_fields,
                    value: { field_names: ['user.name'] },
                  },
                ],
              },
            })
            .expect(500);

          expect(body.attributes.summary).toEqual({
            failed: 1,
            skipped: 0,
            succeeded: 0,
            total: 1,
          });
          expect(body.attributes.errors[0]).toEqual({
            err_code: 'USER_INSUFFICIENT_RULE_PRIVILEGES',
            message: 'User does not have permission to edit custom highlighted fields',
            status_code: 500,
            rules: [
              {
                id: createdRule.id,
                name: createdRule.name,
              },
            ],
          });
        });

        it('should fail dry run bulk deleting investigation_fields', async () => {
          const ruleId = 'ruleId';
          const createdRule = await createRule(supertest, log, {
            ...getSimpleRule(ruleId),
            investigation_fields: { field_names: ['host.name', 'user.name'] },
          });

          const restrictedUser = { username: role, password: 'changeme' };
          const restrictedApis = detectionsApi.withUser(restrictedUser);

          const { body } = await restrictedApis
            .performRulesBulkAction({
              query: { dry_run: true },
              body: {
                ids: [createdRule.id],
                action: BulkActionTypeEnum.edit,
                [BulkActionTypeEnum.edit]: [
                  {
                    type: BulkActionEditTypeEnum.delete_investigation_fields,
                    value: { field_names: ['user.name'] },
                  },
                ],
              },
            })
            .expect(500);

          expect(body.attributes.summary).toEqual({
            failed: 1,
            skipped: 0,
            succeeded: 0,
            total: 1,
          });
          expect(body.attributes.errors[0]).toEqual({
            err_code: 'USER_INSUFFICIENT_RULE_PRIVILEGES',
            message: 'User does not have permission to edit custom highlighted fields',
            status_code: 500,
            rules: [
              {
                id: createdRule.id,
                name: createdRule.name,
              },
            ],
          });
        });
      });
    });
  });
};
