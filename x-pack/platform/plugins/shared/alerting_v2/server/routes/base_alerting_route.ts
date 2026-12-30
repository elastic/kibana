/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type {
  IKibanaResponse,
  OnRequestValidationError,
  RouteConfigOptions,
  RouteMethod,
} from '@kbn/core-http-server';
import type { RouteHandler } from '@kbn/core-di-server';
import { errorResponseSchema, type ErrorResponse } from '@kbn/alerting-v2-schemas';
import { treeifyError } from '@kbn/zod/v4';
import { injectable } from 'inversify';
import merge from 'lodash/merge';
import { ALERTING_V2_ENABLED_SETTING_ID } from '@kbn/alerting-v2-constants';
import { ALERTING_ERROR_CODES } from '../lib/errors/error_codes';
import { ALERTING_LOG_CODES } from '../lib/errors/error_codes';
import type { AlertingLabels } from '../lib/services/logger_service/types';
import type { AlertingRouteContext } from './alerting_route_context';
import { getCommonErrorOasOperationObject } from './common_error_oas_examples';
import { deepMergeRouteOptions } from './deep_merge_route_options';
import { deriveErrorCodeFromStatus } from '../lib/errors/derive_error_code';
import { computeRouteValidate, type AlertingRouteSchemas } from './compute_route_validate';
import { ZodRequestValidationError } from './zod_request_validation';

/**
 * Re-exported so route authors keep a single import surface
 * (`./base_alerting_route`) for the abstract class and the schemas contract
 * they need to extend it.
 */
export type { AlertingRouteSchemas } from './compute_route_validate';

/**
 * Structured context attached to `Boom` errors via `Boom.<method>(msg, data)`
 * — surfaced to clients on the response body as `code` / `details`.
 *
 * `code`    — stable, machine-readable identifier (e.g. `RULE_NOT_FOUND`).
 * `details` — arbitrary structured context (resource id, validation issues).
 */
export interface AlertingBoomData {
  code?: string;
  details?: Record<string, unknown>;
}

/** Name of the `Server-Timing` metric covering a route's handler (kill-switch check and `execute()`). */
const ROUTE_TIMING_NAME = 'alerting-v2-route';

@injectable()
export abstract class BaseAlertingRoute implements RouteHandler {
  protected static readonly defaultOptions: RouteConfigOptions<RouteMethod> = {
    access: 'internal',
    tags: ['oas-tag:alerting-v2'],
    availability: { stability: 'experimental', since: '9.5.0' },
  };

  protected static readonly routeOptions: RouteConfigOptions<RouteMethod> = {};

  public static get options(): RouteConfigOptions<RouteMethod> {
    const merged = deepMergeRouteOptions(BaseAlertingRoute.defaultOptions, this.routeOptions);
    const subclassOas = this.routeOptions.oasOperationObject;

    // Keep shared error examples when subclasses add their own OAS fragment.
    return {
      ...merged,
      oasOperationObject: async () => {
        const common = getCommonErrorOasOperationObject();
        if (!subclassOas) {
          return common;
        }
        const extra = await subclassOas();
        if (typeof extra === 'string') {
          throw new Error(
            'Alerting v2 route oasOperationObject must return an object so it can be composed with shared common-error examples'
          );
        }
        return merge({}, common, extra);
      },
    };
  }

  /**
   * Universal error responses merged into every route's OAS.
   * Subclass status codes win. Route-specific codes (400/404/409/…) stay on subclasses.
   */
  protected static readonly commonResponses: NonNullable<AlertingRouteSchemas['response']> = {
    401: {
      body: () => errorResponseSchema,
      description: 'Indicates the request was not authenticated.',
    },
    403: {
      body: () => errorResponseSchema,
      description:
        'Indicates the user does not have the required privileges to perform the request.',
    },
    500: {
      body: () => errorResponseSchema,
      description: 'Indicates an unexpected server-side error.',
    },
    503: {
      body: () => errorResponseSchema,
      description:
        'Indicates the alerting engine is disabled by the `alerting:v2:enabled` advanced setting.',
    },
  };

  /**
   * Documents the 400 emitted by {@link BaseAlertingRoute.onRequestValidationError}
   * for routes that validate requests. Kibana core validates the mapped
   * response against this metadata in dev mode and surfaces it in the generated
   * OAS. Subclasses that declare their own 400 (e.g. a domain-specific
   * description) override it via the `validate` getter's merge.
   */
  protected static readonly requestValidationErrorResponse: NonNullable<
    AlertingRouteSchemas['response']
  >[number] = {
    body: () => errorResponseSchema,
    description: 'Indicates the request failed schema validation.',
  };

  /**
   * Maps a request schema-validation failure to the alerting v2
   * {@link ErrorResponse} shape so validation errors are indistinguishable from
   * the domain errors produced by {@link BaseAlertingRoute.onError}. `details.errors`
   * mirrors the tree the domain-level parsers attach, so a caller reads one
   * shape whichever layer rejected the body. Only `details.source` is a stable
   * key; `details.errors` is `treeifyError` output, owned by the validation
   * library and not part of the public contract (see the errors README). Wired into
   * `validate.onRequestValidationError` by the `validate` getter for routes that
   * declare request schemas. `bypassErrorFormat` keeps the flat body verbatim,
   * matching `errorResponseSchema` (see `onError` for the rationale).
   */
  protected static readonly onRequestValidationError: OnRequestValidationError = (
    error,
    _request,
    response
  ) => {
    const { rawError } = error;

    const body: ErrorResponse = {
      code: deriveErrorCodeFromStatus(400),
      error: 'Bad Request',
      message: error.message,
      details: {
        source: error.source,
        ...(rawError instanceof ZodRequestValidationError && {
          errors: treeifyError(rawError.zodError),
        }),
      },
    };

    return response.customError({ statusCode: 400, body, bypassErrorFormat: true });
  };

  /**
   * Subclasses declare raw Zod request schemas and response descriptors here.
   * The `validate` static getter below delegates to `computeRouteValidate`
   * which wraps the request schemas with `buildRouteValidationWithZod` so
   * each route stays declarative.
   */
  protected static schemas: AlertingRouteSchemas = {};

  public static get validate() {
    const { request } = this.schemas;
    const hasRequestSchemas = Boolean(request && (request.params || request.query || request.body));

    const response: NonNullable<AlertingRouteSchemas['response']> = {
      ...this.commonResponses,
      ...(this.schemas.response ?? {}),
    };

    const merged: AlertingRouteSchemas = { ...this.schemas, response };

    if (hasRequestSchemas) {
      if (response[400] === undefined) {
        response[400] = this.requestValidationErrorResponse;
      }
      merged.onRequestValidationError = this.onRequestValidationError;
    }

    return computeRouteValidate(merged);
  }

  protected abstract readonly routeName: string;

  constructor(protected readonly ctx: AlertingRouteContext) {}

  async handle(): Promise<IKibanaResponse> {
    const timer = this.ctx.request.serverTiming.start(ROUTE_TIMING_NAME, this.routeName);

    try {
      await this.assertAlertingEnabled();
      return await this.execute();
    } catch (e) {
      return this.onError(e);
    } finally {
      timer.end();
    }
  }

  protected abstract execute(): Promise<IKibanaResponse>;

  /**
   * Global kill switch for the alerting v2 HTTP surface.
   *
   * Reads the `alerting:v2:enabled` advanced setting and short-circuits with
   * a 503 `ALERTING_DISABLED` error before any route-specific work runs
   * when the operator has turned the engine off.
   */
  private async assertAlertingEnabled(): Promise<void> {
    const enabled = await this.ctx.settings.get(ALERTING_V2_ENABLED_SETTING_ID);

    if (!enabled) {
      throw Boom.serverUnavailable('Alerting is disabled.', {
        code: ALERTING_ERROR_CODES.ALERTING_DISABLED,
      });
    }
  }

  protected errorLabels(_e: Boom.Boom | Error): AlertingLabels | undefined {
    return undefined;
  }

  protected onError(e: Boom.Boom | Error): IKibanaResponse {
    const boom = Boom.isBoom(e) ? e : Boom.boomify(e);

    if (boom.output.statusCode >= 500) {
      this.ctx.logger.error({
        error: e,
        code: ALERTING_LOG_CODES.ROUTES_HANDLER_FAILED,
        labels: this.errorLabels(e),
      });
    } else {
      this.ctx.logger.debug({
        message: 'Route handler returned client error',
        labels: { resource: this.routeName },
      });
    }

    const data = (boom.data ?? undefined) as AlertingBoomData | undefined;
    const code = data?.code ?? deriveErrorCodeFromStatus(boom.output.statusCode);
    const payload = boom.output.payload;

    const body: ErrorResponse = {
      code,
      error: payload.error,
      message: payload.message,
      ...(data?.details ? { details: data.details } : {}),
    };

    // `bypassErrorFormat` sends `body` verbatim. Without it, Kibana core's
    // `HapiResponseAdapter.toError` rebuilds the response from a bare Boom
    // envelope (`{ statusCode, error, message }`) and drops every extra field,
    // stripping our `code` / `details`. Bypassing keeps the response aligned
    // with `errorResponseSchema`, the single source of truth for the OAS.
    return this.ctx.response.customError({
      statusCode: boom.output.statusCode,
      body,
      bypassErrorFormat: true,
    });
  }
}
