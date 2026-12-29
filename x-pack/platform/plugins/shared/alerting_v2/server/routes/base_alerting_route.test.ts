/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type {
  KibanaRequest,
  KibanaResponseFactory,
  RouteConfigOptions,
  RouteMethod,
} from '@kbn/core-http-server';
import type { Logger } from '@kbn/core/server';
import { errorResponseSchema } from '@kbn/alerting-v2-schemas';
import { z } from '@kbn/zod/v4';
import { BaseAlertingRoute, type AlertingRouteSchemas } from './base_alerting_route';
import { ALERTING_ERROR_CODES, ALERTING_LOG_CODES } from '../lib/errors/error_codes';
import type { MockUiSettingsClient } from '../lib/services/settings_service/settings_service.mock';
import { deriveErrorCodeFromStatus } from '../lib/errors/derive_error_code';
import { createRouteDependencies } from './test_utils';
import type { computeRouteValidate } from './compute_route_validate';
import { ZodRequestValidationError } from './zod_request_validation';

type ComputedValidate = Exclude<ReturnType<typeof computeRouteValidate>, false>;

type OasOperationObject = Exclude<
  Awaited<ReturnType<NonNullable<RouteConfigOptions<RouteMethod>['oasOperationObject']>>>,
  string
>;
type OasResponse = NonNullable<NonNullable<OasOperationObject['responses']>[string]>;
type OasRequestBody = NonNullable<OasOperationObject['requestBody']>;

/*
 * `responses` entries and `requestBody` are `ReferenceObject | ResponseObject`
 * unions; only the latter carries `content`.
 */
const jsonExamples = (container: OasResponse | OasRequestBody | undefined) =>
  container && 'content' in container
    ? container.content?.['application/json']?.examples
    : undefined;

class TestRoute extends BaseAlertingRoute {
  static routeOptions: RouteConfigOptions<RouteMethod> = {};
  public static schemas: AlertingRouteSchemas = {};

  protected readonly routeName = 'test route';
  public executeFn = jest.fn();
  public onErrorSpy = jest.fn();

  protected async execute() {
    return this.executeFn();
  }

  protected onError(e: Boom.Boom | Error) {
    const result = this.onErrorSpy(e);

    if (result) {
      return result;
    }

    return super.onError(e);
  }
}

describe('BaseAlertingRoute', () => {
  let response: jest.Mocked<KibanaResponseFactory>;
  let mockLogger: jest.Mocked<Logger>;
  let mockUiSettingsClient: MockUiSettingsClient;
  let route: TestRoute;
  let serverTiming: KibanaRequest['serverTiming'];

  beforeEach(() => {
    const deps = createRouteDependencies();
    serverTiming = deps.ctx.request.serverTiming;
    response = deps.response;
    mockLogger = deps.mockLogger;
    mockUiSettingsClient = deps.mockUiSettingsClient;
    route = new TestRoute(deps.ctx);
  });

  it('delegates to execute() and returns the result', async () => {
    const expectedResponse = response.ok({ body: { id: '123' } });
    route.executeFn.mockResolvedValue(expectedResponse);

    const result = await route.handle();

    expect(result).toBe(expectedResponse);
    expect(route.executeFn).toHaveBeenCalledTimes(1);
  });

  describe('server timing', () => {
    it('records a timing event named after the route when execute() succeeds', async () => {
      route.executeFn.mockResolvedValue(response.ok({ body: {} }));

      await route.handle();

      expect(serverTiming.getEvents()).toEqual([
        { name: 'alerting-v2-route', description: 'test route', duration: expect.any(Number) },
      ]);
    });

    it('records a timing event when execute() throws', async () => {
      route.executeFn.mockRejectedValue(Boom.notFound('rule not found'));

      await route.handle();

      expect(serverTiming.getEvents()).toHaveLength(1);
    });

    it('records a timing event when the kill switch short-circuits the request', async () => {
      mockUiSettingsClient.get.mockResolvedValue(false);

      await route.handle();

      expect(route.executeFn).not.toHaveBeenCalled();
      expect(serverTiming.getEvents()).toHaveLength(1);
    });
  });

  describe('alerting kill switch', () => {
    it('short-circuits with a 503 ALERTING_DISABLED error when the setting is off', async () => {
      mockUiSettingsClient.get.mockResolvedValue(false);

      await route.handle();

      expect(route.executeFn).not.toHaveBeenCalled();
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 503,
        body: {
          code: ALERTING_ERROR_CODES.ALERTING_DISABLED,
          error: 'Service Unavailable',
          message: 'Alerting is disabled.',
        },
        bypassErrorFormat: true,
      });
    });

    it('runs execute() when the setting is on', async () => {
      mockUiSettingsClient.get.mockResolvedValue(true);
      const expectedResponse = response.ok({ body: { id: '123' } });
      route.executeFn.mockResolvedValue(expectedResponse);

      const result = await route.handle();

      expect(result).toBe(expectedResponse);
      expect(route.executeFn).toHaveBeenCalledTimes(1);
    });
  });

  describe('onError', () => {
    it('sets bypassErrorFormat so the flat { code, error, message, details? } body reaches the client verbatim', async () => {
      route.executeFn.mockRejectedValue(
        Boom.notFound('Rule "abc" not found.', {
          code: 'RULE_NOT_FOUND',
          details: { rule_id: 'abc' },
        })
      );

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith(
        expect.objectContaining({ bypassErrorFormat: true })
      );
    });

    it('returns { code, error, message } for plain Boom errors (no data attached)', async () => {
      route.executeFn.mockRejectedValue(Boom.notFound('rule not found'));

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 404,
        body: {
          code: 'NOT_FOUND',
          error: 'Not Found',
          message: 'rule not found',
        },
        bypassErrorFormat: true,
      });
    });

    it('uses the domain-specific code from boom.data when provided', async () => {
      route.executeFn.mockRejectedValue(
        Boom.notFound('Rule "abc" not found.', { code: 'RULE_NOT_FOUND' })
      );

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 404,
        body: {
          code: 'RULE_NOT_FOUND',
          error: 'Not Found',
          message: 'Rule "abc" not found.',
        },
        bypassErrorFormat: true,
      });
    });

    it('includes structured details from boom.data when provided', async () => {
      route.executeFn.mockRejectedValue(
        Boom.notFound('Rule "abc" not found.', {
          code: 'RULE_NOT_FOUND',
          details: { rule_id: 'abc' },
        })
      );

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 404,
        body: {
          code: 'RULE_NOT_FOUND',
          error: 'Not Found',
          message: 'Rule "abc" not found.',
          details: { rule_id: 'abc' },
        },
        bypassErrorFormat: true,
      });
    });

    it('preserves an empty details object when boom.data explicitly attaches one', async () => {
      route.executeFn.mockRejectedValue(
        Boom.badRequest('Invalid input', { code: 'INVALID_INPUT', details: {} })
      );

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 400,
        body: {
          code: 'INVALID_INPUT',
          error: 'Bad Request',
          message: 'Invalid input',
          details: {},
        },
        bypassErrorFormat: true,
      });
    });

    it('lets a domain-specific code win over the status-derived fallback', async () => {
      route.executeFn.mockRejectedValue(
        Boom.internal('downstream offline', { code: 'DOWNSTREAM_UNAVAILABLE' })
      );

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: {
          code: 'DOWNSTREAM_UNAVAILABLE',
          error: 'Internal Server Error',
          message: 'An internal server error occurred',
        },
        bypassErrorFormat: true,
      });
    });

    it('derives the code from the status via deriveErrorCodeFromStatus for unusual statuses', async () => {
      route.executeFn.mockRejectedValue(Boom.boomify(new Error('teapot'), { statusCode: 418 }));

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 418,
        body: {
          code: deriveErrorCodeFromStatus(418),
          error: "I'm a teapot",
          message: 'teapot',
        },
        bypassErrorFormat: true,
      });
    });

    it('boomifies non-Boom errors to 500 with a derived code', async () => {
      route.executeFn.mockRejectedValue(new TypeError('cannot read property'));

      await route.handle();

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: {
          code: 'INTERNAL_SERVER_ERROR',
          error: 'Internal Server Error',
          message: 'An internal server error occurred',
        },
        bypassErrorFormat: true,
      });
    });

    it('logs 5xx errors at error level with the original error attached', async () => {
      const cause = new TypeError('boom');
      route.executeFn.mockRejectedValue(cause);

      await route.handle();

      expect(mockLogger.error).toHaveBeenCalledWith('boom', {
        labels: { code: ALERTING_LOG_CODES.ROUTES_HANDLER_FAILED },
        error: expect.objectContaining({ message: 'boom', type: 'TypeError' }),
      });
      expect(mockLogger.debug).not.toHaveBeenCalled();
    });

    it('logs 4xx errors at debug level only', async () => {
      route.executeFn.mockRejectedValue(Boom.notFound('rule not found'));

      await route.handle();

      expect(mockLogger.debug).toHaveBeenCalledWith('Route handler returned client error', {
        labels: { resource: 'test route' },
      });
      expect(mockLogger.error).not.toHaveBeenCalled();
    });
  });

  describe('static options merging', () => {
    afterEach(() => {
      TestRoute.routeOptions = {};
    });

    it('returns default options when no routeOptions are declared', () => {
      expect(TestRoute.options).toEqual(
        expect.objectContaining({
          access: 'internal',
          tags: ['oas-tag:alerting-v2'],
          availability: { stability: 'experimental', since: '9.5.0' },
          oasOperationObject: expect.any(Function),
        })
      );
    });

    it('merges routeOptions with defaults', () => {
      TestRoute.routeOptions = { summary: 'Get a rule' };

      expect(TestRoute.options).toEqual(
        expect.objectContaining({
          access: 'internal',
          tags: ['oas-tag:alerting-v2'],
          availability: { stability: 'experimental', since: '9.5.0' },
          summary: 'Get a rule',
          oasOperationObject: expect.any(Function),
        })
      );
    });

    it('overrides defaults with child values', () => {
      TestRoute.routeOptions = { access: 'public' };

      expect(TestRoute.options).toEqual(
        expect.objectContaining({
          access: 'public',
          tags: ['oas-tag:alerting-v2'],
          availability: { stability: 'experimental', since: '9.5.0' },
          oasOperationObject: expect.any(Function),
        })
      );
    });

    it('concatenates arrays from parent and child', () => {
      TestRoute.routeOptions = { tags: ['extra-tag'] };

      expect(TestRoute.options).toEqual(
        expect.objectContaining({
          access: 'internal',
          tags: ['oas-tag:alerting-v2', 'extra-tag'],
          availability: { stability: 'experimental', since: '9.5.0' },
          oasOperationObject: expect.any(Function),
        })
      );
    });

    it('deep merges nested objects', () => {
      TestRoute.routeOptions = { availability: { since: '1.0' } };

      expect(TestRoute.options).toEqual(
        expect.objectContaining({
          access: 'internal',
          tags: ['oas-tag:alerting-v2'],
          availability: { stability: 'experimental', since: '1.0' },
          oasOperationObject: expect.any(Function),
        })
      );
    });

    it('includes shared OAS examples for common error responses', async () => {
      const oas = await TestRoute.options.oasOperationObject!();

      expect(typeof oas).not.toBe('string');
      if (typeof oas === 'string') {
        throw new Error('expected object OAS fragment');
      }

      expect(jsonExamples(oas.responses?.[401])?.unauthorized).toEqual(
        expect.objectContaining({
          value: expect.objectContaining({ code: 'UNAUTHORIZED' }),
        })
      );
      expect(jsonExamples(oas.responses?.[403])?.forbidden).toEqual(
        expect.objectContaining({
          value: expect.objectContaining({ code: 'FORBIDDEN' }),
        })
      );
      expect(jsonExamples(oas.responses?.[500])?.internalServerError).toEqual(
        expect.objectContaining({
          value: expect.objectContaining({
            code: ALERTING_ERROR_CODES.INTERNAL_SERVER_ERROR,
          }),
        })
      );
      expect(jsonExamples(oas.responses?.[503])?.alertingDisabled).toEqual(
        expect.objectContaining({
          value: expect.objectContaining({
            code: ALERTING_ERROR_CODES.ALERTING_DISABLED,
          }),
        })
      );
    });

    it('composes subclass oasOperationObject with common error examples', async () => {
      TestRoute.routeOptions = {
        oasOperationObject: () => ({
          requestBody: {
            content: {
              'application/json': {
                examples: {
                  createRuleRequest: {
                    summary: 'Create a rule',
                    value: { name: 'my rule' },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              content: {
                'application/json': {
                  examples: {
                    createRuleResponse: {
                      summary: 'Created rule',
                      value: { id: 'rule-1', name: 'my rule' },
                    },
                  },
                },
              },
            },
          },
        }),
      };

      const oas = await TestRoute.options.oasOperationObject!();
      expect(typeof oas).not.toBe('string');
      if (typeof oas === 'string') {
        throw new Error('expected object OAS fragment');
      }

      expect(jsonExamples(oas.requestBody)?.createRuleRequest).toBeDefined();
      expect(jsonExamples(oas.responses?.[200])?.createRuleResponse).toBeDefined();
      expect(jsonExamples(oas.responses?.[401])?.unauthorized).toBeDefined();
      expect(jsonExamples(oas.responses?.[503])?.alertingDisabled).toBeDefined();
    });
  });

  describe('static validate getter', () => {
    afterEach(() => {
      TestRoute.schemas = {};
    });

    it('emits the shared 401/403/500/503 responses even when the subclass declares no schemas', () => {
      const validate = TestRoute.validate as ComputedValidate;

      expect(
        Object.keys(validate.response ?? {})
          .map(Number)
          .sort((a, b) => a - b)
      ).toEqual([401, 403, 500, 503]);

      expect(validate.response?.[401]?.body?.()).toEqual(errorResponseSchema);
      expect(validate.response?.[403]?.body?.()).toEqual(errorResponseSchema);
      expect(validate.response?.[500]?.body?.()).toEqual(errorResponseSchema);
      expect(validate.response?.[503]?.body?.()).toEqual(errorResponseSchema);
    });

    it('merges the subclass response schemas with the common ones', () => {
      const okSchemaFactory = jest.fn(() => z.object({ id: z.string() }));

      TestRoute.schemas = {
        response: {
          200: {
            body: okSchemaFactory,
            description: 'Indicates a successful call.',
          },
        },
      };

      const validate = TestRoute.validate as ComputedValidate;

      expect(
        Object.keys(validate.response ?? {})
          .map(Number)
          .sort((a, b) => a - b)
      ).toEqual([200, 401, 403, 500, 503]);

      expect(validate.response?.[200]?.body).toEqual(okSchemaFactory);
    });

    it('lets the subclass override a common status code (e.g. a specialized 500 description)', () => {
      TestRoute.schemas = {
        response: {
          500: {
            description: 'Specialized 500 description for this route.',
          },
        },
      };

      const validate = TestRoute.validate as ComputedValidate;

      expect(validate.response?.[500]?.description).toBe(
        'Specialized 500 description for this route.'
      );
    });

    it('replaces (does not deep-merge) a common response when the subclass declares the same status', () => {
      TestRoute.schemas = {
        response: {
          500: {
            description: 'Specialized 500 description for this route.',
          },
        },
      };

      const validate = TestRoute.validate as ComputedValidate;

      expect(validate.response?.[500]?.body).toBeUndefined();
    });

    it('lets the subclass override a common response body with its own schema', () => {
      const subclassUnauthorizedBody = jest.fn(() => z.object({ reason: z.string() }));

      TestRoute.schemas = {
        response: {
          401: {
            body: subclassUnauthorizedBody,
            description: 'Custom unauthorized payload.',
          },
        },
      };

      const validate = TestRoute.validate as ComputedValidate;

      expect(validate.response?.[401]?.body).toEqual(subclassUnauthorizedBody);
      expect(validate.response?.[401]?.description).toBe('Custom unauthorized payload.');
    });

    it('returns the subclass request schemas correctly', () => {
      TestRoute.schemas = {
        request: {
          params: z.object({ id: z.string() }),
          query: z.object({ page: z.number().optional() }),
          body: z.object({ name: z.string() }),
        },
      };

      const validate = TestRoute.validate as ComputedValidate;

      expect(validate.request?.params).toBeDefined();
      expect(validate.request?.query).toBeDefined();
      expect(validate.request?.body).toBeDefined();
    });

    it('attaches onRequestValidationError and documents a 400 when request schemas are declared', () => {
      TestRoute.schemas = { request: { body: z.object({ name: z.string() }) } };

      const validate = TestRoute.validate as ComputedValidate;

      expect(validate.onRequestValidationError).toEqual(expect.any(Function));
      expect(validate.response?.[400]?.body?.()).toEqual(errorResponseSchema);
    });

    it('omits onRequestValidationError and the validation 400 when no request schemas are declared', () => {
      TestRoute.schemas = { response: { 200: { description: 'Indicates a successful call.' } } };

      const validate = TestRoute.validate as ComputedValidate;

      expect(validate.onRequestValidationError).toBeUndefined();
      expect(validate.response?.[400]).toBeUndefined();
    });

    it('lets a subclass specialize the 400 description while keeping errorResponseSchema', () => {
      TestRoute.schemas = {
        request: { body: z.object({ name: z.string() }) },
        response: {
          400: { body: () => errorResponseSchema, description: 'Invalid rule payload.' },
        },
      };

      const validate = TestRoute.validate as ComputedValidate;

      expect(validate.response?.[400]?.description).toBe('Invalid rule payload.');
      expect(validate.response?.[400]?.body?.()).toEqual(errorResponseSchema);
    });
  });

  describe('onRequestValidationError', () => {
    afterEach(() => {
      TestRoute.schemas = {};
    });

    it('maps a request validation failure to the flat { code, error, message, details } ErrorResponse shape', async () => {
      TestRoute.schemas = { request: { body: z.object({ name: z.string() }) } };
      const validate = TestRoute.validate as ComputedValidate;

      await validate.onRequestValidationError?.(
        {
          message: '[request body.name]: expected value of type [string] but got [undefined]',
          source: 'body',
          rawError: new Error('invalid'),
        },
        {} as unknown as KibanaRequest,
        response
      );

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 400,
        body: {
          code: deriveErrorCodeFromStatus(400),
          error: 'Bad Request',
          message: '[request body.name]: expected value of type [string] but got [undefined]',
          details: { source: 'body' },
        },
        bypassErrorFormat: true,
      });
    });

    it('adds the per-field errors when the rejection carries the Zod issues', async () => {
      const schema = z.object({ name: z.string(), age: z.number() });
      TestRoute.schemas = { request: { body: schema } };
      const validate = TestRoute.validate as ComputedValidate;

      const parsed = schema.safeParse({ age: 'not-a-number' });
      const rawError = new ZodRequestValidationError(
        (parsed as { success: false; error: z.ZodError }).error
      );

      await validate.onRequestValidationError?.(
        { message: rawError.message, source: 'body', rawError },
        {} as unknown as KibanaRequest,
        response
      );

      expect(response.customError).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            details: {
              source: 'body',
              errors: expect.objectContaining({
                properties: {
                  name: { errors: [expect.any(String)] },
                  age: { errors: [expect.any(String)] },
                },
              }),
            },
          }),
        })
      );
    });
  });
});
