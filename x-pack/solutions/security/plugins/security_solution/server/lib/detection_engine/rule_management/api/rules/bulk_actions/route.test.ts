/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER, Subject } from 'rxjs';
import { gapFillStatus } from '@kbn/alerting-plugin/common';
import { DETECTION_ENGINE_RULES_BULK_ACTION } from '../../../../../../../common/constants';
import { mlServicesMock } from '../../../../../machine_learning/mocks';
import { buildMlAuthz } from '../../../../../machine_learning/authz';
import {
  getEmptyFindResult,
  getBulkDisableRuleActionRequest,
  getBulkActionEditRequest,
  getFindResultWithSingleHit,
  getFindResultWithMultiHits,
  getBulkActionEditAlertSuppressionRequest,
} from '../../../../routes/__mocks__/request_responses';
import { requestContextMock, serverMock, requestMock } from '../../../../routes/__mocks__';
import { performBulkActionRoute } from './route';
import {
  getPerformBulkActionEditSchemaMock,
  getBulkDisableRuleActionSchemaMock,
  getPerformBulkActionDuplicateSchemaMock,
} from '../../../../../../../common/api/detection_engine/rule_management/mocks';
import { BulkActionsDryRunErrCodeEnum } from '../../../../../../../common/api/detection_engine';
import { BulkActionTypeEnum } from '../../../../../../../common/api/detection_engine/rule_management';
import { SecurityRuleChangeTrackingAction } from '../../../../../../../common/detection_engine/rule_management/rule_change_tracking';
import { DETECTION_RULE_DUPLICATE_EVENT } from '../../../../../telemetry/event_based/events';
import { analyticsServiceMock } from '@kbn/core/server/mocks';
import { createMockEndpointAppContextService } from '../../../../../../endpoint/mocks';
import { validateRuleResponseActions as _validateRuleResponseActions } from '../../../../../../endpoint/services';
import { duplicateExceptions as _duplicateExceptions } from '../../../logic/actions/duplicate_exceptions';

jest.mock('../../../../../machine_learning/authz');
jest.mock('../../../logic/actions/duplicate_exceptions');

const validateRuleResponseActionsMock = _validateRuleResponseActions as jest.Mock;
const duplicateExceptionsMock = _duplicateExceptions as jest.Mock;

jest.mock('../../../../../../endpoint/services', () => {
  const actualModule = jest.requireActual('../../../../../../endpoint/services');
  return {
    ...actualModule,
    validateRuleResponseActions: jest.fn(actualModule.validateRuleResponseActions),
  };
});

describe('Perform bulk action route', () => {
  let server: ReturnType<typeof serverMock.create>;
  let clients: ReturnType<typeof requestContextMock.createTools>['clients'];
  let context: ReturnType<typeof requestContextMock.createTools>['context'];
  let ml: ReturnType<typeof mlServicesMock.createSetupContract>;
  const mockRule = getFindResultWithSingleHit().data[0];

  beforeEach(async () => {
    server = serverMock.create();
    ({ clients, context } = requestContextMock.createTools());
    ml = mlServicesMock.createSetupContract();

    context.securitySolution.getEndpointService.mockReturnValue(
      createMockEndpointAppContextService()
    );

    clients.rulesClient.find.mockResolvedValue(getFindResultWithSingleHit());
    clients.rulesClient.bulkDisableRules.mockResolvedValue({
      rules: [mockRule],
      errors: [],
      total: 1,
    });
    clients.rulesClient.create.mockResolvedValue(mockRule);
    duplicateExceptionsMock.mockResolvedValue([]);
    performBulkActionRoute(server.router, ml);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  describe('status codes', () => {
    it('returns 200 when performing bulk action with all dependencies present', async () => {
      const response = await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({
        success: true,
        rules_count: 1,
        attributes: {
          results: someBulkActionResults(),
          summary: {
            failed: 0,
            skipped: 0,
            succeeded: 1,
            total: 1,
          },
        },
      });
    });

    it("returns 200 when provided filter query doesn't match any rules", async () => {
      clients.rulesClient.find.mockResolvedValue(getEmptyFindResult());
      const response = await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );
      expect(response.status).toEqual(200);
      expect(response.body).toEqual({
        success: true,
        rules_count: 0,
        attributes: {
          results: someBulkActionResults(),
          summary: {
            failed: 0,
            skipped: 0,
            succeeded: 0,
            total: 0,
          },
        },
      });
    });

    it('returns 400 when provided filter query matches too many rules', async () => {
      clients.rulesClient.find.mockResolvedValue(
        getFindResultWithMultiHits({ data: [], total: Infinity })
      );
      const response = await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );
      expect(response.status).toEqual(400);
      expect(response.body).toEqual({
        message: 'More than 10000 rules matched the filter query. Try to narrow it down.',
        status_code: 400,
      });
    });

    it('returns 403 if alert suppression license is not sufficient', async () => {
      (context.licensing.license.hasAtLeast as jest.Mock).mockReturnValue(false);
      const response = await server.inject(
        getBulkActionEditAlertSuppressionRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.body).toEqual({
        message: 'Alert suppression is enabled with platinum license or above.',
        status_code: 403,
      });
    });

    it('returns 403 for dry run mode if alert suppression license is not sufficient', async () => {
      (context.licensing.license.hasAtLeast as jest.Mock).mockReturnValue(false);
      const response = await server.inject(
        { ...getBulkActionEditAlertSuppressionRequest(), query: { dry_run: 'true' } },
        requestContextMock.convertContext(context)
      );

      expect(response.body).toEqual({
        message: 'Alert suppression is enabled with platinum license or above.',
        status_code: 403,
      });
    });
  });

  describe('delete action', () => {
    const getBulkDeleteRequest = () =>
      requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getBulkDisableRuleActionSchemaMock(), action: BulkActionTypeEnum.delete },
      });

    it('returns 200 with the rule in deleted when bulkDeleteRules succeeds', async () => {
      clients.detectionRulesClient.bulkDeleteRules.mockResolvedValue({
        rules: [mockRule],
        errors: [],
        skipped: [],
      });

      const response = await server.inject(
        getBulkDeleteRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body).toEqual({
        success: true,
        rules_count: 1,
        attributes: {
          results: someBulkActionResults(),
          summary: {
            failed: 0,
            skipped: 0,
            succeeded: 1,
            total: 1,
          },
        },
      });
      expect(response.body.attributes.results.deleted).toHaveLength(1);
      expect(response.body.attributes.results.deleted[0].id).toEqual(mockRule.id);
    });

    it('returns 200 with skipped rules when rules were not found', async () => {
      clients.detectionRulesClient.bulkDeleteRules.mockResolvedValue({
        rules: [],
        errors: [],
        skipped: [{ id: mockRule.id, name: mockRule.name, skip_reason: 'RULE_NOT_FOUND' }],
      });

      const response = await server.inject(
        getBulkDeleteRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body.attributes.summary).toEqual({
        failed: 0,
        skipped: 1,
        succeeded: 0,
        total: 1,
      });
      expect(response.body.attributes.results.skipped).toEqual([
        { id: mockRule.id, name: mockRule.name, skip_reason: 'RULE_NOT_FOUND' },
      ]);
    });

    it('returns 200 with skipped rules when rules are not found at fetch time', async () => {
      const missingId = 'missing-rule-id';
      clients.rulesClient.find.mockResolvedValue(getEmptyFindResult());
      clients.detectionRulesClient.bulkDeleteRules.mockResolvedValue({
        rules: [],
        errors: [],
        skipped: [],
      });

      const response = await server.inject(
        requestMock.create({
          method: 'patch',
          path: DETECTION_ENGINE_RULES_BULK_ACTION,
          body: { query: undefined, ids: [missingId], action: BulkActionTypeEnum.delete },
        }),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body.attributes.summary).toEqual({
        failed: 0,
        skipped: 1,
        succeeded: 0,
        total: 1,
      });
      expect(response.body.attributes.results.skipped).toEqual([
        { id: missingId, skip_reason: 'RULE_NOT_FOUND' },
      ]);
    });

    it('returns 500 when rules fail to be fetched for a reason other than not found', async () => {
      const brokenId = 'broken-rule-id';
      clients.rulesClient.find.mockRejectedValue(new Error('Internal error'));
      clients.detectionRulesClient.bulkDeleteRules.mockResolvedValue({
        rules: [],
        errors: [],
        skipped: [],
      });

      const response = await server.inject(
        requestMock.create({
          method: 'patch',
          path: DETECTION_ENGINE_RULES_BULK_ACTION,
          body: { query: undefined, ids: [brokenId], action: BulkActionTypeEnum.delete },
        }),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body.attributes.summary).toEqual({
        failed: 1,
        skipped: 0,
        succeeded: 0,
        total: 1,
      });
      expect(response.body.attributes.errors).toEqual([
        { message: 'Internal error', status_code: 500, rules: [{ id: brokenId }] },
      ]);
    });

    it('returns 200 with skipped rules when rules are not found at fetch time during dry run', async () => {
      const missingId = 'missing-rule-id';
      clients.rulesClient.find.mockResolvedValue(getEmptyFindResult());

      const response = await server.inject(
        requestMock.create({
          method: 'patch',
          path: DETECTION_ENGINE_RULES_BULK_ACTION,
          query: { dry_run: true },
          body: { query: undefined, ids: [missingId], action: BulkActionTypeEnum.delete },
        }),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body.attributes.summary).toEqual({
        failed: 0,
        skipped: 1,
        succeeded: 0,
        total: 1,
      });
    });

    it('returns 500 with mixed success, skipped, and error in one request', async () => {
      const failedRuleId = 'failed-rule-id';
      clients.detectionRulesClient.bulkDeleteRules.mockResolvedValue({
        rules: [mockRule],
        errors: [
          {
            message: 'Internal error',
            status: 500,
            rule: { id: failedRuleId, name: 'Failed Rule' },
          },
        ],
        skipped: [{ id: 'skipped-rule-id', name: 'Skipped Rule', skip_reason: 'RULE_NOT_FOUND' }],
      });

      const response = await server.inject(
        getBulkDeleteRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body.attributes.summary).toEqual({
        failed: 1,
        skipped: 1,
        succeeded: 1,
        total: 3,
      });
      expect(response.body.attributes.results.deleted).toHaveLength(1);
      expect(response.body.attributes.results.skipped).toEqual([
        { id: 'skipped-rule-id', name: 'Skipped Rule', skip_reason: 'RULE_NOT_FOUND' },
      ]);
    });

    it('returns 500 when deletion fails with a non-404 error', async () => {
      clients.detectionRulesClient.bulkDeleteRules.mockResolvedValue({
        rules: [],
        errors: [
          {
            message: 'Test error',
            status: 500,
            rule: { id: mockRule.id, name: mockRule.name },
          },
        ],
        skipped: [],
      });

      const response = await server.inject(
        getBulkDeleteRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        message: 'Bulk edit failed',
        status_code: 500,
        attributes: {
          errors: [
            {
              message: 'Test error',
              status_code: 500,
              rules: [{ id: mockRule.id, name: mockRule.name }],
            },
          ],
          results: someBulkActionResults(),
          summary: {
            failed: 1,
            skipped: 0,
            succeeded: 0,
            total: 1,
          },
        },
      });
    });
  });

  describe('rules execution failures', () => {
    it('returns an error when rulesClient.bulkDisableRules fails', async () => {
      clients.rulesClient.bulkDisableRules.mockResolvedValue({
        rules: [],
        errors: [
          {
            message: 'Test error',
            rule: {
              id: mockRule.id,
              name: mockRule.name,
            },
          },
        ],
        total: 1,
      });
      const response = await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );
      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        message: 'Bulk edit failed',
        status_code: 500,
        attributes: {
          errors: [
            {
              message: 'Test error',
              status_code: 500,
              rules: [
                {
                  id: '04128c15-0d1b-4716-a4c5-46997ac7f3bd',
                  name: 'Detect Root/Admin Users',
                },
              ],
            },
          ],
          results: someBulkActionResults(),
          summary: {
            failed: 1,
            skipped: 0,
            succeeded: 0,
            total: 1,
          },
        },
      });
    });

    it('returns error if machine learning rule validation fails', async () => {
      (buildMlAuthz as jest.Mock).mockReturnValueOnce({
        validateRuleType: jest
          .fn()
          .mockResolvedValue({ valid: false, message: 'mocked validation message' }),
      });
      const response = await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        attributes: {
          errors: [
            {
              message: 'mocked validation message',
              err_code: BulkActionsDryRunErrCodeEnum.MACHINE_LEARNING_AUTH,
              status_code: 403,
              rules: [
                {
                  id: '04128c15-0d1b-4716-a4c5-46997ac7f3bd',
                  name: 'Detect Root/Admin Users',
                },
              ],
            },
          ],
          results: someBulkActionResults(),
          summary: {
            failed: 1,
            skipped: 0,
            succeeded: 0,
            total: 1,
          },
        },
        message: 'Bulk edit failed',
        status_code: 500,
      });
    });

    it('returns error if machine learning rule validation fails in dry run mode', async () => {
      (buildMlAuthz as jest.Mock).mockReturnValueOnce({
        validateRuleType: jest
          .fn()
          .mockResolvedValue({ valid: false, message: 'mocked validation message' }),
      });
      const response = await server.inject(
        { ...getBulkDisableRuleActionRequest(), query: { dry_run: 'true' } },
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        attributes: {
          errors: [
            {
              message: 'mocked validation message',
              err_code: BulkActionsDryRunErrCodeEnum.MACHINE_LEARNING_AUTH,
              status_code: 403,
              rules: [
                {
                  id: '04128c15-0d1b-4716-a4c5-46997ac7f3bd',
                  name: 'Detect Root/Admin Users',
                },
              ],
            },
          ],
          results: someBulkActionResults(),
          summary: {
            failed: 1,
            skipped: 0,
            succeeded: 0,
            total: 1,
          },
        },
        message: 'Bulk edit failed',
        status_code: 500,
      });
    });

    it('returns partial failure error if update of few rules fail', async () => {
      clients.rulesClient.bulkEdit.mockResolvedValue({
        rules: [mockRule, mockRule],
        skipped: [],
        errors: [
          {
            message: 'mocked validation message',
            rule: { id: 'failed-rule-id-1', name: 'Detect Root/Admin Users' },
          },
          {
            message: 'mocked validation message',
            rule: { id: 'failed-rule-id-2', name: 'Detect Root/Admin Users' },
          },
          {
            message: 'test failure',
            rule: { id: 'failed-rule-id-3', name: 'Detect Root/Admin Users' },
          },
        ],
        total: 5,
      });

      const response = await server.inject(
        getBulkActionEditRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        attributes: {
          summary: {
            failed: 3,
            succeeded: 2,
            skipped: 0,
            total: 5,
          },
          errors: [
            {
              message: 'mocked validation message',
              rules: [
                {
                  id: 'failed-rule-id-1',
                  name: 'Detect Root/Admin Users',
                },
                {
                  id: 'failed-rule-id-2',
                  name: 'Detect Root/Admin Users',
                },
              ],
              status_code: 500,
            },
            {
              message: 'test failure',
              rules: [
                {
                  id: 'failed-rule-id-3',
                  name: 'Detect Root/Admin Users',
                },
              ],
              status_code: 500,
            },
          ],
          results: someBulkActionResults(),
        },
        message: 'Bulk edit partially failed',
        status_code: 500,
      });
    });

    it('return error message limited to length of 1000, to prevent large response size', async () => {
      clients.rulesClient.bulkDisableRules.mockResolvedValue({
        rules: [],
        errors: [
          {
            message: 'a'.repeat(1_300),
            rule: {
              id: mockRule.id,
              name: mockRule.name,
            },
          },
        ],
        total: 1,
      });
      const response = await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );
      expect(response.status).toEqual(500);
      expect(response.body.attributes.errors[0].message.length).toEqual(1000);
    });

    it('returns partial failure error if one if rules from ids params can`t be fetched', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          ids: [mockRule.id, 'failed-mock-id'],
          query: undefined,
        },
      });

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        attributes: {
          summary: {
            failed: 1,
            skipped: 0,
            succeeded: 1,
            total: 2,
          },
          errors: [
            {
              message: 'Rule not found',
              status_code: 500,
              rules: [
                {
                  id: 'failed-mock-id',
                },
              ],
            },
          ],
          results: someBulkActionResults(),
        },
        message: 'Bulk edit partially failed',
        status_code: 500,
      });
      expect(clients.rulesClient.bulkDisableRules).toHaveBeenCalledWith({
        ids: [mockRule.id],
        changeTracking: { metadata: { bulkCount: 2 } },
      });
    });

    it('reports not found errors without calling bulkEdit when no edit rules can be fetched', async () => {
      clients.rulesClient.find.mockResolvedValue(getEmptyFindResult());

      const response = await server.inject(
        requestMock.create({
          method: 'patch',
          path: DETECTION_ENGINE_RULES_BULK_ACTION,
          body: { ...getPerformBulkActionEditSchemaMock(), query: undefined, ids: ['missing-id'] },
        }),
        requestContextMock.convertContext(context)
      );

      expect(clients.rulesClient.bulkEdit).not.toHaveBeenCalled();
      expect(response.status).toEqual(500);
      expect(response.body.attributes.summary).toEqual({
        failed: 1,
        skipped: 0,
        succeeded: 0,
        total: 1,
      });
      expect(response.body.attributes.errors).toEqual([
        { message: 'Rule not found', status_code: 500, rules: [{ id: 'missing-id' }] },
      ]);
    });
  });

  describe('rule skipping', () => {
    it('returns partial failure error with skipped rules if some rule updates fail and others are skipped', async () => {
      clients.rulesClient.bulkEdit.mockResolvedValue({
        rules: [mockRule, mockRule],
        skipped: [
          { id: 'skipped-rule-id-1', name: 'Skipped Rule 1', skip_reason: 'RULE_NOT_MODIFIED' },
          { id: 'skipped-rule-id-2', name: 'Skipped Rule 2', skip_reason: 'RULE_NOT_MODIFIED' },
        ],
        errors: [
          {
            message: 'test failure',
            rule: { id: 'failed-rule-id-3', name: 'Detect Root/Admin Users' },
          },
        ],
        total: 5,
      });

      const response = await server.inject(
        getBulkActionEditRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        attributes: {
          summary: {
            failed: 1,
            skipped: 2,
            succeeded: 2,
            total: 5,
          },
          errors: [
            {
              message: 'test failure',
              rules: [
                {
                  id: 'failed-rule-id-3',
                  name: 'Detect Root/Admin Users',
                },
              ],
              status_code: 500,
            },
          ],
          results: someBulkActionResults(),
        },
        message: 'Bulk edit partially failed',
        status_code: 500,
      });
    });

    it('returns success with skipped rules if some rules are skipped, but no errors are reported', async () => {
      clients.rulesClient.bulkEdit.mockResolvedValue({
        rules: [mockRule, mockRule],
        skipped: [
          { id: 'skipped-rule-id-1', name: 'Skipped Rule 1', skip_reason: 'RULE_NOT_MODIFIED' },
          { id: 'skipped-rule-id-2', name: 'Skipped Rule 2', skip_reason: 'RULE_NOT_MODIFIED' },
        ],
        errors: [],
        total: 4,
      });

      const response = await server.inject(
        getBulkActionEditRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(200);
      expect(response.body).toEqual({
        attributes: {
          summary: {
            failed: 0,
            skipped: 2,
            succeeded: 2,
            total: 4,
          },
          results: someBulkActionResults(),
        },
        rules_count: 4,
        success: true,
      });
    });

    it('returns 500 with skipped rules if some rules are skipped, but some errors are reported', async () => {
      clients.rulesClient.bulkEdit.mockResolvedValue({
        rules: [mockRule, mockRule],
        skipped: [
          { id: 'skipped-rule-id-1', name: 'Skipped Rule 1', skip_reason: 'RULE_NOT_MODIFIED' },
          { id: 'skipped-rule-id-2', name: 'Skipped Rule 2', skip_reason: 'RULE_NOT_MODIFIED' },
        ],
        errors: [
          {
            message: 'test failure',
            rule: { id: 'failed-rule-id-3', name: 'Detect Root/Admin Users' },
          },
        ],
        total: 5,
      });

      const response = await server.inject(
        getBulkActionEditRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.status).toEqual(500);
      expect(response.body).toEqual({
        attributes: {
          summary: {
            failed: 1,
            skipped: 2,
            succeeded: 2,
            total: 5,
          },
          results: someBulkActionResults(),
          errors: [
            {
              message: 'test failure',
              rules: [{ id: 'failed-rule-id-3', name: 'Detect Root/Admin Users' }],
              status_code: 500,
            },
          ],
        },
        message: 'Bulk edit partially failed',
        status_code: 500,
      });
    });
  });

  describe('request validation', () => {
    it('rejects payloads with no action', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getBulkDisableRuleActionSchemaMock(), action: undefined },
      });
      const result = server.validate(request);
      expect(result.badRequest).toHaveBeenCalledWith(
        "action: Invalid discriminator value. Expected 'delete' | 'disable' | 'enable' | 'export' | 'duplicate' | 'run' | 'fill_gaps' | 'edit'"
      );
    });

    it('rejects payloads with unknown action', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getBulkDisableRuleActionSchemaMock(), action: 'unknown' },
      });
      const result = server.validate(request);
      expect(result.badRequest).toHaveBeenCalledWith(
        "action: Invalid discriminator value. Expected 'delete' | 'disable' | 'enable' | 'export' | 'duplicate' | 'run' | 'fill_gaps' | 'edit'"
      );
    });

    it('accepts payloads with no query', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getBulkDisableRuleActionSchemaMock(), query: undefined },
      });
      const result = server.validate(request);

      expect(result.ok).toHaveBeenCalled();
    });

    it('accepts payloads with query and action', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: getBulkDisableRuleActionSchemaMock(),
      });
      const result = server.validate(request);

      expect(result.ok).toHaveBeenCalled();
    });

    it('rejects payloads with incorrect typing for ids', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getBulkDisableRuleActionSchemaMock(), ids: 'test fake' },
      });
      const result = server.validate(request);
      expect(result.badRequest).toHaveBeenCalledWith(
        'ids: Invalid input: expected array, received string'
      );
    });

    it('rejects payload if there are more than 1000 ids in payload for any action', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: undefined,
          ids: Array.from({ length: 1001 }).map(() => 'fake-id'),
        },
      });

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual('More than 1000 ids sent for bulk action.');
    });

    it('rejects payload if there are more than 1000 ids in payload for edit actions', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getPerformBulkActionEditSchemaMock(),
          query: undefined,
          ids: Array.from({ length: 1001 }).map(() => 'fake-id'),
        },
      });

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual('More than 1000 ids sent for bulk action.');
    });

    it('rejects payload if both query and ids defined', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: '',
          ids: ['fake-id'],
        },
      });

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual(
        'Both query and ids are sent. Define either ids or query in request payload.'
      );
    });

    it('rejects payloads if ids is empty', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getBulkDisableRuleActionSchemaMock(), ids: [] },
      });
      const result = server.validate(request);
      expect(result.badRequest).toHaveBeenCalledWith(
        expect.stringContaining('ids: Too small: expected array to have >=1 items')
      );
    });

    it('rejects payloads if property "edit" actions is empty', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getPerformBulkActionEditSchemaMock(), edit: [] },
      });
      const result = server.validate(request);
      expect(result.badRequest).toHaveBeenCalledWith(
        expect.stringContaining('edit: Too small: expected array to have >=1 items')
      );
    });

    it('rejects payloads if search query dry_run is invalid', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: getPerformBulkActionEditSchemaMock(),
        query: { dry_run: 'invalid' },
      });
      const result = server.validate(request);
      expect(result.badRequest).toHaveBeenCalledWith(
        expect.stringContaining(
          'dry_run: Invalid option: expected one of "true"|"false", dry_run: Invalid input: expected boolean, received string'
        )
      );
    });

    it('rejects payload if both ids and gap range are defined', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: undefined,
          ids: ['id'],
          gaps_range_start: '2025-01-01T00:00:00.000Z',
          gaps_range_end: '2025-01-02T00:00:00.000Z',
        },
      });

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual(
        'gaps_range_start, gaps_range_end and gap_fill_statuses must be provided together.'
      );
    });

    it('rejects payload if only gaps_range_start is defined without gaps_range_end', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: '',
          gaps_range_start: '2025-01-01T00:00:00.000Z',
        },
      });

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual(
        'gaps_range_start, gaps_range_end and gap_fill_statuses must be provided together.'
      );
    });

    it('rejects payload if only gaps_range_end is defined without gaps_range_start', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: '',
          gaps_range_end: '2025-01-02T00:00:00.000Z',
        },
      });

      const response = await server.inject(request, requestContextMock.convertContext(context));

      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual(
        'gaps_range_start, gaps_range_end and gap_fill_statuses must be provided together.'
      );
    });

    it('rejects payload if gaps range is provided without gap_fill_statuses', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: '',
          gaps_range_start: '2025-01-01T00:00:00.000Z',
          gaps_range_end: '2025-01-02T00:00:00.000Z',
        },
      });
      const response = await server.inject(request, requestContextMock.convertContext(context));
      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual(
        'gaps_range_start, gaps_range_end and gap_fill_statuses must be provided together.'
      );
    });

    it('rejects payload if gap_fill_statuses are provided without gaps range', async () => {
      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: '',
          gap_fill_statuses: [gapFillStatus.UNFILLED],
        },
      });
      const response = await server.inject(request, requestContextMock.convertContext(context));
      expect(response.status).toEqual(400);
      expect(response.body.message).toEqual(
        'gaps_range_start, gaps_range_end and gap_fill_statuses must be provided together.'
      );
    });

    it('validates endpoint response actions for duplicate bulk action', async () => {
      const request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: getPerformBulkActionDuplicateSchemaMock(),
      });

      await server.inject(request, requestContextMock.convertContext(context));

      expect(validateRuleResponseActionsMock).toHaveBeenCalledWith({
        checkOsqueryResponseActionAuthz: expect.any(Function),
        endpointAuthz: expect.any(Object),
        endpointService: expect.any(Object),
        spaceId: 'default',
        rulePayload: { response_actions: mockRule.params.responseActions },
        skipRunscriptPayloadValidation: true,
      });
    });

    it('passes the duplicated response actions as the payload so dry run is not a no-op', async () => {
      // A duplicate persists these actions on a new rule, so it is validated like a create.
      // Passing `{}` with `existingRule` would make each one look like it is being *removed*,
      // so validation would skip them all and a dry run would report success for a duplicate
      // that `create` goes on to deny.
      const responseActions = [
        {
          actionTypeId: '.osquery' as const,
          params: { savedQueryId: 'saved-query-1' },
        },
      ];
      clients.rulesClient.find.mockResolvedValue({
        ...getFindResultWithSingleHit(),
        data: [{ ...mockRule, params: { ...mockRule.params, responseActions } }],
      });

      const request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: getPerformBulkActionDuplicateSchemaMock(),
      });

      await server.inject(request, requestContextMock.convertContext(context));

      // Params reach the validator in the snake_case payload shape, as they would on a create.
      expect(validateRuleResponseActionsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          skipRunscriptPayloadValidation: true,
          rulePayload: {
            response_actions: [
              {
                action_type_id: '.osquery',
                params: expect.objectContaining({ saved_query_id: 'saved-query-1' }),
              },
            ],
          },
        })
      );
      // No `existingRule`: nothing is being removed, so nothing should be carved out.
      expect(validateRuleResponseActionsMock.mock.calls[0][0]).not.toHaveProperty('existingRule');
    });
  });

  describe('rule duplication', () => {
    it('creates the duplicate rule with cloned exceptions when include_exceptions is true', async () => {
      const clonedExceptions = [
        {
          id: 'cloned-list-id',
          list_id: 'cloned-list',
          namespace_type: 'single' as const,
          type: 'rule_default' as const,
        },
      ];
      duplicateExceptionsMock.mockResolvedValue(clonedExceptions);
      const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
      context.securitySolution.getAnalytics.mockReturnValue(analytics);

      const request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getPerformBulkActionDuplicateSchemaMock(),
          duplicate: { include_exceptions: true, include_expired_exceptions: true },
        },
      });

      await server.inject(request, requestContextMock.convertContext(context));

      expect(duplicateExceptionsMock).toHaveBeenCalledTimes(1);
      expect(clients.rulesClient.create).toHaveBeenCalledTimes(1);
      expect(clients.rulesClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            params: expect.objectContaining({ exceptionsList: clonedExceptions }),
          }),
          changeTracking: expect.objectContaining({
            action: SecurityRuleChangeTrackingAction.ruleDuplicate,
          }),
        })
      );
      expect(clients.rulesClient.update).not.toHaveBeenCalled();
      expect(analytics.reportEvent).toHaveBeenCalledWith(
        DETECTION_RULE_DUPLICATE_EVENT.eventType,
        expect.objectContaining({ ruleType: 'query' })
      );
    });

    it('creates the duplicate rule with empty exceptions when include_exceptions is false', async () => {
      const request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getPerformBulkActionDuplicateSchemaMock(),
          duplicate: { include_exceptions: false, include_expired_exceptions: false },
        },
      });

      await server.inject(request, requestContextMock.convertContext(context));

      expect(duplicateExceptionsMock).not.toHaveBeenCalled();
      expect(clients.rulesClient.create).toHaveBeenCalledTimes(1);
      expect(clients.rulesClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            params: expect.objectContaining({ exceptionsList: [] }),
          }),
          changeTracking: expect.objectContaining({
            action: SecurityRuleChangeTrackingAction.ruleDuplicate,
          }),
        })
      );
      expect(clients.rulesClient.update).not.toHaveBeenCalled();
    });

    it('deletes cloned rule_default exception lists when rule creation fails', async () => {
      const clonedExceptions = [
        {
          id: 'shared-list-id',
          list_id: 'shared-list',
          namespace_type: 'single' as const,
          type: 'detection' as const,
        },
        {
          id: 'cloned-list-id',
          list_id: 'cloned-list',
          namespace_type: 'single' as const,
          type: 'rule_default' as const,
        },
      ];
      duplicateExceptionsMock.mockResolvedValue(clonedExceptions);
      clients.rulesClient.create.mockRejectedValue(new Error('create failed'));

      const request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getPerformBulkActionDuplicateSchemaMock(),
          duplicate: { include_exceptions: true, include_expired_exceptions: true },
        },
      });

      await server.inject(request, requestContextMock.convertContext(context));

      expect(clients.lists.exceptionListClient.deleteExceptionList).toHaveBeenCalledTimes(1);
      expect(clients.lists.exceptionListClient.deleteExceptionList).toHaveBeenCalledWith({
        id: 'cloned-list-id',
        listId: undefined,
        namespaceType: 'single',
      });
    });

    it('does not delete exception lists when rule creation succeeds', async () => {
      duplicateExceptionsMock.mockResolvedValue([
        {
          id: 'cloned-list-id',
          list_id: 'cloned-list',
          namespace_type: 'single' as const,
          type: 'rule_default' as const,
        },
      ]);

      const request = requestMock.create({
        method: 'post',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getPerformBulkActionDuplicateSchemaMock(),
          duplicate: { include_exceptions: true, include_expired_exceptions: true },
        },
      });

      await server.inject(request, requestContextMock.convertContext(context));

      expect(clients.lists.exceptionListClient.deleteExceptionList).not.toHaveBeenCalled();
    });
  });

  describe('gap range functionality', () => {
    it('passes gap range and status to rules find when provided with query', async () => {
      const gapStartDate = '2025-01-01T00:00:00.000Z';
      const gapEndDate = '2025-01-02T00:00:00.000Z';

      const request = requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: {
          ...getBulkDisableRuleActionSchemaMock(),
          query: '',
          gaps_range_start: gapStartDate,
          gaps_range_end: gapEndDate,
          gap_fill_statuses: [gapFillStatus.UNFILLED],
        },
      });

      await server.inject(request, requestContextMock.convertContext(context));

      expect(clients.rulesClient.getRuleIdsWithGaps).toHaveBeenCalledWith(
        expect.objectContaining({
          start: gapStartDate,
          end: gapEndDate,
          highestPriorityGapFillStatuses: ['unfilled'],
        })
      );
    });
  });

  describe('batching', () => {
    const rulesNumber = 6_000;
    const rules = Array.from({ length: rulesNumber }, (_, i) => ({ ...mockRule, id: `rule-${i}` }));
    const allRules = getFindResultWithMultiHits({ data: rules, total: rulesNumber });

    const rulesFor = (ids: string[]) => rules.filter(({ id }) => ids.includes(id));

    beforeEach(() => {
      clients.rulesClient.find.mockResolvedValue(allRules);
      clients.rulesClient.bulkDisableRules.mockImplementation(async ({ ids = [] }) => ({
        rules: rulesFor(ids),
        errors: [],
        total: ids.length,
      }));
      clients.rulesClient.bulkEnableRules.mockImplementation(async ({ ids = [] }) => ({
        rules: rulesFor(ids),
        errors: [],
        total: ids.length,
        taskIdsFailedToBeEnabled: [],
      }));
      clients.rulesClient.bulkEdit.mockImplementation(async (options) => {
        const ids = 'ids' in options ? (options.ids ?? []) : [];
        return {
          rules: rulesFor(ids),
          skipped: [],
          errors: [],
          total: ids.length,
        };
      });
      clients.detectionRulesClient.bulkDeleteRules.mockImplementation(async ({ rules: batch }) => ({
        rules: batch,
        skipped: [],
        errors: [],
      }));
    });

    const requestFor = (action: 'disable' | 'enable' | 'edit' | 'delete') => {
      if (action === 'disable') {
        return getBulkDisableRuleActionRequest();
      }
      if (action === 'edit') {
        return getBulkActionEditRequest();
      }
      return requestMock.create({
        method: 'patch',
        path: DETECTION_ENGINE_RULES_BULK_ACTION,
        body: { ...getBulkDisableRuleActionSchemaMock(), action: BulkActionTypeEnum[action] },
      });
    };

    const batchIdsFor = (action: 'disable' | 'enable' | 'edit' | 'delete'): string[][] => {
      if (action === 'delete') {
        return clients.detectionRulesClient.bulkDeleteRules.mock.calls.map(([{ rules: batch }]) =>
          batch.map(({ id }) => id)
        );
      }
      const client =
        action === 'enable'
          ? clients.rulesClient.bulkEnableRules
          : action === 'edit'
            ? clients.rulesClient.bulkEdit
            : clients.rulesClient.bulkDisableRules;
      return client.mock.calls.map(([options]) => ('ids' in options ? (options.ids ?? []) : []));
    };

    it.each(['disable', 'enable', 'edit', 'delete'] as const)(
      'processes 6000 rules for %s in batches of 1000',
      async (action) => {
        const response = await server.inject(
          requestFor(action),
          requestContextMock.convertContext(context)
        );

        expect(response.status).toEqual(200);
        expect(response.body).toEqual(
          expect.objectContaining({
            success: true,
            rules_count: rulesNumber,
            attributes: {
              summary: { failed: 0, skipped: 0, succeeded: rulesNumber, total: rulesNumber },
              results: someBulkActionResults(),
            },
          })
        );

        const resultList =
          action === 'delete'
            ? response.body.attributes.results.deleted
            : response.body.attributes.results.updated;
        const otherList =
          action === 'delete'
            ? response.body.attributes.results.updated
            : response.body.attributes.results.deleted;
        expect(resultList).toHaveLength(rulesNumber);
        expect(otherList).toHaveLength(0);
        expect(response.body.attributes.results.created).toHaveLength(0);

        const batches = batchIdsFor(action);
        const ids = batches.flat();
        expect(batches).toHaveLength(6);
        batches.forEach((batch) => expect(batch).toHaveLength(1000));
        expect(ids).toHaveLength(rulesNumber);
        expect(new Set(ids)).toEqual(new Set(rules.map(({ id }) => id)));
      }
    );

    it('reports the total rule count to change tracking on every batch', async () => {
      await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );

      clients.rulesClient.bulkDisableRules.mock.calls.forEach(([{ changeTracking }]) =>
        expect(changeTracking).toEqual({ metadata: { bulkCount: rulesNumber } })
      );
    });

    describe('when a batch fails', () => {
      const notProcessed = 'Not processed: bulk action stopped after an earlier batch failed';
      const unavailable = Object.assign(new Error('Cluster unavailable'), { statusCode: 503 });

      const failOnCall = (call: number) => {
        let calls = 0;
        clients.rulesClient.bulkDisableRules.mockImplementation(async ({ ids = [] }) => {
          calls++;
          if (calls === call) {
            throw unavailable;
          }
          return { rules: rulesFor(ids), errors: [], total: ids.length };
        });
      };

      it('stops, and reports the failed batch and the remaining ids as errors', async () => {
        failOnCall(2);

        const response = await server.inject(
          getBulkDisableRuleActionRequest(),
          requestContextMock.convertContext(context)
        );

        expect(response.status).toEqual(500);
        expect(response.body.message).toEqual('Bulk edit partially failed');
        expect(response.body.attributes.summary).toEqual({
          failed: 5000,
          skipped: 0,
          succeeded: 1000,
          total: rulesNumber,
        });
        expect(response.body.attributes.results.updated).toHaveLength(1000);
        expect(response.body.attributes.errors).toEqual([
          expect.objectContaining({ message: 'Cluster unavailable', status_code: 503 }),
          expect.objectContaining({ message: notProcessed, status_code: 500 }),
        ]);

        const [failed, rest] = response.body.attributes.errors;
        expect(failed.rules).toHaveLength(1000);
        expect(failed.rules[0]).toEqual({ id: 'rule-1000', name: mockRule.name });
        expect(rest.rules).toHaveLength(4000);
        expect(rest.rules[0]).toEqual({ id: 'rule-2000' });
        expect(clients.rulesClient.bulkDisableRules).toHaveBeenCalledTimes(2);
      });

      it('stops the same way when a batch fails to load', async () => {
        clients.rulesClient.find
          .mockResolvedValueOnce(allRules)
          .mockResolvedValueOnce(allRules)
          .mockRejectedValueOnce(unavailable);

        const response = await server.inject(
          getBulkDisableRuleActionRequest(),
          requestContextMock.convertContext(context)
        );

        expect(response.status).toEqual(500);
        expect(response.body.message).toEqual('Bulk edit partially failed');
        expect(response.body.attributes.summary).toEqual({
          failed: 5000,
          skipped: 0,
          succeeded: 1000,
          total: rulesNumber,
        });
        expect(response.body.attributes.errors).toEqual([
          expect.objectContaining({ message: 'Cluster unavailable', status_code: 503 }),
          expect.objectContaining({ message: notProcessed, status_code: 500 }),
        ]);

        const [failed, rest] = response.body.attributes.errors;
        expect(failed.rules).toHaveLength(1000);
        expect(failed.rules[0]).toEqual({ id: 'rule-1000' });
        expect(rest.rules).toHaveLength(4000);
        expect(clients.rulesClient.find).toHaveBeenCalledTimes(3);
        expect(clients.rulesClient.bulkDisableRules).toHaveBeenCalledTimes(1);
      });

      it('reports no remaining ids when the last batch fails', async () => {
        failOnCall(6);

        const response = await server.inject(
          getBulkDisableRuleActionRequest(),
          requestContextMock.convertContext(context)
        );

        expect(response.status).toEqual(500);
        expect(response.body.attributes.summary).toEqual({
          failed: 1000,
          skipped: 0,
          succeeded: 5000,
          total: rulesNumber,
        });
        expect(response.body.attributes.errors).toEqual([
          expect.objectContaining({ message: 'Cluster unavailable', status_code: 503 }),
        ]);
      });

      it('does not count rules that failed to load again', async () => {
        clients.rulesClient.find
          .mockResolvedValueOnce(allRules)
          .mockResolvedValueOnce(allRules)
          .mockResolvedValueOnce(
            getFindResultWithMultiHits({ data: rules.slice(1000, 1990), total: 990 })
          );
        failOnCall(2);

        const response = await server.inject(
          getBulkDisableRuleActionRequest(),
          requestContextMock.convertContext(context)
        );

        expect(response.body.attributes.summary).toEqual({
          failed: 5000,
          skipped: 0,
          succeeded: 1000,
          total: rulesNumber,
        });
        const counts = Object.fromEntries(
          response.body.attributes.errors.map(
            ({ message, rules: failed }: { message: string; rules: unknown[] }) => [
              message,
              failed.length,
            ]
          )
        );
        expect(counts).toEqual({
          'Rule not found': 10,
          'Cluster unavailable': 990,
          [notProcessed]: 4000,
        });
      });

      it('reports a delete batch failure the same way', async () => {
        let calls = 0;
        clients.detectionRulesClient.bulkDeleteRules.mockImplementation(
          async ({ rules: batch }) => {
            calls++;
            if (calls === 3) {
              throw unavailable;
            }
            return { rules: batch, skipped: [], errors: [] };
          }
        );

        const response = await server.inject(
          requestFor('delete'),
          requestContextMock.convertContext(context)
        );

        expect(response.status).toEqual(500);
        expect(response.body.attributes.summary).toEqual({
          failed: 4000,
          skipped: 0,
          succeeded: 2000,
          total: rulesNumber,
        });
        expect(response.body.attributes.results.deleted).toHaveLength(2000);
        expect(clients.detectionRulesClient.bulkDeleteRules).toHaveBeenCalledTimes(3);
      });

      it.each([
        { action: BulkActionTypeEnum.run, method: 'scheduleBackfill' },
        { action: BulkActionTypeEnum.fill_gaps, method: 'bulkFillGapsByRuleIds' },
      ] as const)('returns the original error for $action', async ({ action, method }) => {
        const enabled = rules.map((rule) => ({ ...rule, enabled: true }));
        clients.rulesClient.find.mockResolvedValue(
          getFindResultWithMultiHits({ data: enabled, total: rulesNumber })
        );
        clients.rulesClient[method].mockRejectedValue(
          Object.assign(new Error('Invalid backfill'), { statusCode: 400 })
        );
        const date = new Date().toISOString();

        const response = await server.inject(
          requestMock.create({
            method: 'patch',
            path: DETECTION_ENGINE_RULES_BULK_ACTION,
            body: { query: '', action, [action]: { start_date: date, end_date: date } },
          }),
          requestContextMock.convertContext(context)
        );

        expect(response.status).toEqual(400);
        expect(response.body).toEqual({ message: 'Invalid backfill', status_code: 400 });
        expect(clients.rulesClient[method]).toHaveBeenCalledTimes(1);
      });
    });

    it('stops between batches when the request is aborted', async () => {
      const completed$ = new Subject<void>();
      const { create } = requestMock;
      jest.spyOn(requestMock, 'create').mockImplementation((options) =>
        Object.defineProperty(create(options), 'events', {
          value: { aborted$: NEVER, completed$ },
        })
      );
      clients.rulesClient.bulkDisableRules.mockImplementationOnce(async ({ ids = [] }) => {
        completed$.next();
        return { rules: rules.filter(({ id }) => ids.includes(id)), errors: [], total: ids.length };
      });

      const response = await server.inject(
        getBulkDisableRuleActionRequest(),
        requestContextMock.convertContext(context)
      );

      expect(response.body.message).toEqual('Bulk action was aborted');
      expect(clients.rulesClient.bulkDisableRules).toHaveBeenCalledTimes(1);
    });
  });
});

function someBulkActionResults() {
  return {
    created: expect.any(Array),
    deleted: expect.any(Array),
    updated: expect.any(Array),
    skipped: expect.any(Array),
  };
}
