/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { createMockEndpointAppContextService } from '../../../../endpoint/mocks';
import { getEndpointAuthzInitialStateMock } from '../../../../../common/endpoint/service/authz/mocks';
import type { RuleResponseAction } from '../../../../../common/api/detection_engine';
import type { DetectionRulesAuthz } from '../../../../../common/detection_engine/rule_management/authz';
import { getQueryRuleParams } from '../../rule_schema/model/rule_schemas.mock';
import type { RuleParams } from '../../rule_schema';
import { createSecurityRuleParamsAuthorizer } from './authorize_rule_response_actions';

const allowAllRulesAuthz: DetectionRulesAuthz = {
  canReadRules: true,
  canEditRules: true,
  canReadExceptions: true,
  canEditExceptions: true,
  canEnableDisableRules: true,
  canManualRunRules: true,
  canEditCustomHighlightedFields: true,
  canEditInvestigationGuides: true,
  canAccessRulesManagementSettings: true,
};

const isolateResponseAction = (): RuleResponseAction =>
  ({
    actionTypeId: '.endpoint',
    params: { command: 'isolate', comment: 'test' },
  }) as RuleResponseAction;

const paramsWith = (overrides: Partial<RuleParams> = {}): RuleParams =>
  ({ ...getQueryRuleParams(), ...overrides }) as RuleParams;

const paramsWithResponseActions = (responseActions?: RuleResponseAction[]): RuleParams =>
  paramsWith({ responseActions } as Partial<RuleParams>);

describe('createSecurityRuleParamsAuthorizer', () => {
  let endpointAppContextService: ReturnType<typeof createMockEndpointAppContextService>;
  const request = httpServerMock.createKibanaRequest();
  const getRulesAuthz = jest.fn<Promise<DetectionRulesAuthz>, [unknown]>();

  const buildAuthorizer = (
    overrides: Partial<Parameters<typeof createSecurityRuleParamsAuthorizer>[0]> = {}
  ) =>
    createSecurityRuleParamsAuthorizer({
      endpointAppContextService,
      getRulesAuthz,
      ...overrides,
    });

  beforeEach(() => {
    endpointAppContextService = createMockEndpointAppContextService();
    // Default to a fully-privileged user so response-action tests are not
    // incidentally blocked by the read-auth field checks.
    getRulesAuthz.mockReset();
    getRulesAuthz.mockResolvedValue(allowAllRulesAuthz);
  });

  describe('response actions', () => {
    it('skips getEndpointAuthz when creating with no response actions', async () => {
      await expect(
        buildAuthorizer().authorize(paramsWithResponseActions(), { request })
      ).resolves.toBeUndefined();

      expect(endpointAppContextService.getEndpointAuthz).not.toHaveBeenCalled();
    });

    it('skips getEndpointAuthz when updating with empty response actions on both sides', async () => {
      await expect(
        buildAuthorizer().authorize(paramsWithResponseActions([]), {
          request,
          previousParams: paramsWithResponseActions([]),
        })
      ).resolves.toBeUndefined();

      expect(endpointAppContextService.getEndpointAuthz).not.toHaveBeenCalled();
    });

    it('resolves when the user is authorized for the added response action', async () => {
      endpointAppContextService.getEndpointAuthz.mockResolvedValue(
        getEndpointAuthzInitialStateMock({ canIsolateHost: true })
      );

      await expect(
        buildAuthorizer().authorize(paramsWithResponseActions([isolateResponseAction()]), {
          request,
        })
      ).resolves.toBeUndefined();

      expect(endpointAppContextService.getEndpointAuthz).toHaveBeenCalledWith(request, {
        cache: true,
      });
    });

    it('throws a 403 Boom error when the user lacks privileges for the added response action', async () => {
      endpointAppContextService.getEndpointAuthz.mockResolvedValue(
        getEndpointAuthzInitialStateMock({ canIsolateHost: false })
      );

      const error = await buildAuthorizer()
        .authorize(paramsWithResponseActions([isolateResponseAction()]), { request })
        .catch((e) => e);

      expect(Boom.isBoom(error)).toBe(true);
      expect(error.output.statusCode).toBe(403);
    });

    it('calls getEndpointAuthz when removing response actions from a previous rule', async () => {
      endpointAppContextService.getEndpointAuthz.mockResolvedValue(
        getEndpointAuthzInitialStateMock({ canIsolateHost: true })
      );

      await expect(
        buildAuthorizer().authorize(paramsWithResponseActions([]), {
          request,
          previousParams: paramsWithResponseActions([isolateResponseAction()]),
        })
      ).resolves.toBeUndefined();

      expect(endpointAppContextService.getEndpointAuthz).toHaveBeenCalledWith(request, {
        cache: true,
      });
    });

    it('re-authorizes a response action that is unchanged from the previous params', async () => {
      // A retained (unchanged) response action must still be privilege-checked on every write,
      // because the fields that select its targets (query/index/schedule) can change while the
      // action object does not. An unauthorized caller is therefore blocked even when the response
      // action is byte-for-byte unchanged. This also proves the internal camelCase params are
      // reconciled with the previous params (otherwise the action would look "changed").
      endpointAppContextService.getEndpointAuthz.mockResolvedValue(
        getEndpointAuthzInitialStateMock({ canIsolateHost: false })
      );
      const responseActions = [isolateResponseAction()];

      await expect(
        buildAuthorizer().authorize(paramsWithResponseActions(responseActions), {
          request,
          previousParams: paramsWithResponseActions(responseActions),
        })
      ).rejects.toThrow('User is not authorized to create/update isolate response action');

      expect(endpointAppContextService.getEndpointAuthz).toHaveBeenCalledWith(request, {
        cache: true,
      });
    });

    it('uses the request-scoped osquery authz checker for osquery response actions', async () => {
      const osqueryCheck = jest.fn().mockResolvedValue(undefined);
      const getOsqueryResponseActionsAuthzChecker = jest.fn().mockReturnValue(osqueryCheck);
      const osqueryAction = {
        actionTypeId: '.osquery',
        params: { savedQueryId: 'saved-query-1' },
      } as RuleResponseAction;

      await buildAuthorizer({ getOsqueryResponseActionsAuthzChecker }).authorize(
        paramsWithResponseActions([osqueryAction]),
        { request }
      );

      expect(getOsqueryResponseActionsAuthzChecker).toHaveBeenCalledWith(request);
      expect(osqueryCheck).toHaveBeenCalledWith(
        expect.objectContaining({ saved_query_id: 'saved-query-1' })
      );
    });

    const osqueryAction = () =>
      ({ actionTypeId: '.osquery', params: { savedQueryId: 'q' } }) as RuleResponseAction;

    it('preserves the status code of a validator error thrown from a different class', async () => {
      // Simulates osquery's own CustomHttpRequestError: a non-Boom error carrying a
      // numeric `statusCode` that is NOT an instanceof the security_solution class.
      const osqueryError = Object.assign(new Error('not authorized for osquery'), {
        statusCode: 403,
      });

      const error = await buildAuthorizer({
        getOsqueryResponseActionsAuthzChecker: () => jest.fn().mockRejectedValue(osqueryError),
      })
        .authorize(paramsWithResponseActions([osqueryAction()]), { request })
        .catch((e) => e);

      expect(Boom.isBoom(error)).toBe(true);
      expect(error.output.statusCode).toBe(403);
      expect(error.message).toBe('not authorized for osquery');
    });

    it('defaults to a 400 status code for a thrown error without a status code', async () => {
      const error = await buildAuthorizer({
        getOsqueryResponseActionsAuthzChecker: () => jest.fn().mockRejectedValue(new Error('boom')),
      })
        .authorize(paramsWithResponseActions([osqueryAction()]), { request })
        .catch((e) => e);

      expect(Boom.isBoom(error)).toBe(true);
      expect(error.output.statusCode).toBe(400);
    });
  });
});
