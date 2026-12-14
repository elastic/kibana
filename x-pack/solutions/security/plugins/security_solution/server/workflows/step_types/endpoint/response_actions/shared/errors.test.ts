/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import { RESPONSE_ACTION_STEP_EXECUTION_ERROR_CODES } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { HOST_NOT_ENROLLED } from '../../../../../endpoint/services/actions/clients/lib/base_response_actions_client';
import { buildActionNotFoundMessage } from '../../../../../endpoint/services/actions/utils/fetch_action_request_by_id';
import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../../../endpoint/errors';
import {
  mapDispatchError,
  toResponseActionExecutionError,
  UNSUPPORTED_AGENT_CAPABILITY_RULE,
} from './errors';

const options = { stepId: 'security.isolateHost', privilege: 'canIsolateHost' };
const apiError = (status: number, body: object = {}, message = 'HTTP error') =>
  new KibanaApiCallError({ status, body, headers: {}, message });

describe('response action errors', () => {
  describe('toResponseActionExecutionError', () => {
    it.each(RESPONSE_ACTION_STEP_EXECUTION_ERROR_CODES)(
      'should classify %s and disable retries',
      (code) => {
        const permissionCodes = ['MISSING_PRIVILEGE'];
        const error = toResponseActionExecutionError(code, 'message', {
          privilege: 'canIsolateHost',
          status: 403,
        });
        expect(error).toBeInstanceOf(ExecutionError);
        expect(error).toMatchObject({
          type: permissionCodes.includes(code) ? 'PermissionError' : 'ValidationError',
          message: 'message',
          retryable: false,
          details: { code, privilege: 'canIsolateHost', status: 403 },
        });
      }
    );

    it('should allow a retry only when asked', () => {
      expect(
        toResponseActionExecutionError('REQUEST_REJECTED', 'm', undefined, { retryable: true })
      ).toMatchObject({ retryable: true });
    });
  });

  describe('mapDispatchError', () => {
    describe('step error rules', () => {
      const errorRules = [UNSUPPORTED_AGENT_CAPABILITY_RULE];
      const body = {
        message: 'missing capability',
        attributes: { code: ENDPOINT_ROUTE_ERROR_CODES.UNSUPPORTED_AGENT_CAPABILITY },
      };

      it('should map a coded 400 without retries', () => {
        expect(mapDispatchError(apiError(400, body), { ...options, errorRules })).toMatchObject({
          kind: 'rejected',
          error: {
            type: 'ValidationError',
            retryable: false,
            details: { code: 'UNSUPPORTED_AGENT_CAPABILITY', status: 400 },
            message:
              'At least one host does not support the requested options (missing capability). No action was created.',
          },
        });
      });

      it('should keep an uncoded 400 rejected and a coded 404 unconfirmed', () => {
        expect(mapDispatchError(apiError(400), { ...options, errorRules })).toMatchObject({
          error: { details: { code: 'REQUEST_REJECTED' } },
        });
        expect(mapDispatchError(apiError(404, body), { ...options, errorRules })).toEqual({
          kind: 'unconfirmed',
          reason: 'request failed after dispatch: missing capability',
        });
      });

      it('should use the first matching rule', () => {
        expect(
          mapDispatchError(apiError(400, body), {
            ...options,
            errorRules: [
              { ...UNSUPPORTED_AGENT_CAPABILITY_RULE, message: () => 'first' },
              UNSUPPORTED_AGENT_CAPABILITY_RULE,
            ],
          })
        ).toMatchObject({ error: { message: 'first' } });
      });

      it('should preserve space rejections before checking rules', () => {
        expect(
          mapDispatchError(apiError(400, { ...body, message: HOST_NOT_ENROLLED }), {
            ...options,
            errorRules,
          })
        ).toEqual(
          mapDispatchError(apiError(400, { ...body, message: HOST_NOT_ENROLLED }), options)
        );
      });

      it.each([400, 401, 403, 404, 408, 429, 500])(
        'should preserve HTTP %s when rules are omitted or empty',
        (status) => {
          const error = apiError(status, body);
          expect(mapDispatchError(error, { ...options, errorRules: [] })).toEqual(
            mapDispatchError(error, options)
          );
        }
      );
    });

    it('should pin the route message used to identify hosts outside the space', () => {
      expect(HOST_NOT_ENROLLED).toBe('The host does not have Elastic Defend integration installed');
      expect(
        mapDispatchError(apiError(400, { message: HOST_NOT_ENROLLED }), options)
      ).toMatchObject({
        kind: 'rejected',
        error: {
          type: 'ValidationError',
          retryable: false,
          details: { code: 'AGENTS_NOT_IN_SPACE' },
          message:
            'None of the endpoint_ids is an Elastic Defend host in this space. No action was created.',
        },
      });
    });

    it.each([401, 403])('should reject HTTP %s with the missing privilege', (status) => {
      expect(mapDispatchError(apiError(status, { message: 'denied' }), options)).toMatchObject({
        kind: 'rejected',
        error: {
          type: 'PermissionError',
          retryable: false,
          details: { code: 'MISSING_PRIVILEGE', privilege: 'canIsolateHost', status },
          message: `security.isolateHost request was refused (HTTP ${status}): denied. No action was created.`,
        },
      });
    });

    it.each([400, 409, 422, 499])(
      'should reject other HTTP %s as a rejected request without retries',
      (status) => {
        const message = 'The following agent IDs do not support isolate: a';
        expect(mapDispatchError(apiError(status, { message }), options)).toMatchObject({
          kind: 'rejected',
          error: {
            type: 'ValidationError',
            retryable: false,
            details: { code: 'REQUEST_REJECTED', status },
            message: `security.isolateHost request was rejected (HTTP ${status}): ${message}. No action was created.`,
          },
        });
      }
    );

    it('should let the engine retry HTTP 429, which is rejected before anything is sent', () => {
      expect(mapDispatchError(apiError(429, { message: 'busy' }), options)).toMatchObject({
        kind: 'rejected',
        error: { retryable: true, details: { code: 'REQUEST_REJECTED', status: 429 } },
      });
    });

    it('should map the route code for an agent outside the space', () => {
      const message = 'Agent host-b not found';
      expect(
        mapDispatchError(
          apiError(404, {
            message,
            attributes: { code: ENDPOINT_ROUTE_ERROR_CODES.AGENT_NOT_IN_SPACE },
          }),
          options
        )
      ).toMatchObject({
        kind: 'rejected',
        error: {
          type: 'ValidationError',
          retryable: false,
          details: { code: 'AGENTS_NOT_IN_SPACE' },
          message: `At least one of the endpoint_ids is not an Elastic Defend host in this space (${message}). No action was created.`,
        },
      });
    });

    it('should not read the agent outside the space code from a non-404', () => {
      expect(
        mapDispatchError(
          apiError(400, {
            message: 'x',
            attributes: { code: ENDPOINT_ROUTE_ERROR_CODES.AGENT_NOT_IN_SPACE },
          }),
          options
        )
      ).toMatchObject({ kind: 'rejected', error: { details: { code: 'REQUEST_REJECTED' } } });
    });

    // Before dispatch the route sends a host outside the space with a code and fails other checks with a 400,
    // so a 404 without the code comes from after the Fleet action was sent (ex. the agent re-check when the
    // request doc is written) and the action may exist.
    it.each([
      [{ message: 'Agent host-b not found' }],
      [{ message: 'x', attributes: { code: 'OTHER' } }],
      [{ message: 'x', attributes: null }],
      [{ message: buildActionNotFoundMessage('') }],
    ])('should leave a 404 without the agent outside the space code unconfirmed: %p', (body) => {
      expect(mapDispatchError(apiError(404, body), options)).toEqual({
        kind: 'unconfirmed',
        reason: `request failed after dispatch: ${body.message}`,
      });
    });

    it('should leave a 404 from the route reading back the created action unconfirmed', () => {
      const message = buildActionNotFoundMessage('action-1');
      expect(message).toBe("Action with id 'action-1' not found.");
      expect(mapDispatchError(apiError(404, { message }), options)).toEqual({
        kind: 'unconfirmed',
        reason: `action read-back failed: ${message}`,
      });
    });

    it.each([{}, { message: 123 }, null])(
      'should fall back to the error message for body %p',
      (body) => {
        const error = new KibanaApiCallError({
          status: 400,
          headers: {},
          body,
          message: 'fallback',
        });
        expect(mapDispatchError(error, options)).toMatchObject({
          kind: 'rejected',
          error: {
            message:
              'security.isolateHost request was rejected (HTTP 400): fallback. No action was created.',
          },
        });
      }
    );

    it('should compare the host message only for HTTP 400', () => {
      expect(
        mapDispatchError(apiError(403, { message: HOST_NOT_ENROLLED }), options)
      ).toMatchObject({
        kind: 'rejected',
        error: { details: { code: 'MISSING_PRIVILEGE' } },
      });
      expect(mapDispatchError(apiError(400, {}, HOST_NOT_ENROLLED), options)).toMatchObject({
        kind: 'rejected',
        error: { details: { code: 'REQUEST_REJECTED' } },
      });
    });

    it('should cap the route message at 1000 characters', () => {
      expect(mapDispatchError(apiError(400, { message: 'x'.repeat(1001) }), options)).toMatchObject(
        {
          kind: 'rejected',
          error: {
            message: `security.isolateHost request was rejected (HTTP 400): ${'x'.repeat(1000)}. No action was created.`,
          },
        }
      );
    });

    it.each([
      apiError(408),
      apiError(500),
      apiError(503),
      apiError(599),
      new Error('socket hang up'),
      new Error('aborted'),
      'timeout',
      null,
      undefined,
    ])('should leave dispatch unconfirmed for %p', (error) => {
      expect(mapDispatchError(error, options)).toEqual({
        kind: 'unconfirmed',
        reason: expect.any(String),
      });
    });
  });
});
