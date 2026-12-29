/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * AWS Lambda Connector
 *
 * Provides Lambda function management capabilities:
 * - Invoke functions (sync and async)
 * - List functions
 * - Get function details
 *
 * Authentication uses the aws_credentials auth type which stores
 * Access Key ID and Secret Access Key as encrypted secrets and
 * signs requests automatically via an axios interceptor (SigV4).
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
// An AWS region such as us-east-1 or us-gov-west-1; the same pattern endpoints.json requires.
const REGION_PATTERN = /^[a-z]{2,5}(-[a-z]+)+-\d{1,2}$/;

// AWS Lambda API limits: function name/ARN (incl. qualifier) 170, qualifier 128.
// A function name, a partial or full ARN, optionally with a version or alias, as AWS spells it.
const FUNCTION_NAME =
  /^(arn:(aws[a-zA-Z-]*)?:lambda:)?((eusc-)?[a-z]{2}((-gov)|(-iso([a-z]?)))?-[a-z]+-\d{1}:)?(\d{12}:)?(function:)?([a-zA-Z0-9-_\.]+)(:(\$LATEST(\.PUBLISHED)?|[a-zA-Z0-9-_]+))?$/;
// A version or alias: `$LATEST`, `$LATEST.PUBLISHED`, or a name.
const QUALIFIER = /^(\$LATEST(\.PUBLISHED)?|[a-zA-Z0-9-_$]+)$/;
const FUNCTION_NAME_MAX_LENGTH = 170;
const QUALIFIER_MAX_LENGTH = 128;
const MARKER_MAX_LENGTH = 2048;
// https://docs.aws.amazon.com/lambda/latest/api/API_ListFunctions.html
const LIST_FUNCTIONS_MAX_ITEMS = 10000;

interface LambdaApiResponse {
  data: unknown;
  status: number;
  headers?: Record<string, unknown>;
}

/**
 * Make an authenticated request to the Lambda API.
 * SigV4 signing is handled transparently by the aws_credentials auth interceptor.
 */
async function callLambdaApi(
  ctx: ActionContext,
  method: 'GET' | 'POST',
  path: string,
  queryParams: Record<string, string> = {},
  body?: string,
  extraHeaders?: Record<string, string>
): Promise<LambdaApiResponse> {
  const { region } = ctx.config as { region: string };
  const baseUrl = serverUrl(ENDPOINTS, 'api', { region });

  const sortedParams = Object.keys(queryParams).sort();
  const queryString = sortedParams
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(queryParams[key])}`)
    .join('&');

  const url = `${baseUrl}${path}${queryString ? `?${queryString}` : ''}`;

  const headers: Record<string, string> = {};
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }

  try {
    const response =
      method === 'POST'
        ? await ctx.client.post(url, body, { headers })
        : await ctx.client.get(url, { headers });

    return response;
  } catch (error: unknown) {
    const err = error as {
      response?: {
        status?: number;
        statusText?: string;
        data?: unknown;
      };
    };

    let lambdaError: { type: string; message: string } | null = null;
    if (err.response?.data && typeof err.response.data === 'object') {
      const data = err.response.data as Record<string, unknown>;
      if (data.Type || data.Message || data.message) {
        lambdaError = {
          type: (data.Type as string) || 'UnknownError',
          message:
            (data.Message as string) || (data.message as string) || 'An unknown error occurred',
        };
      }
    }

    if (lambdaError) {
      throw new Error(`AWS Lambda Error [${lambdaError.type}]: ${lambdaError.message}`);
    } else if (err.response?.status === 401) {
      throw new Error(
        'Authentication failed. Please check your AWS Access Key ID and Secret Access Key.'
      );
    } else if (err.response?.status === 403) {
      throw new Error(
        'Access denied. Your AWS IAM user lacks the required permissions for this operation.'
      );
    } else {
      throw new Error(
        `AWS Lambda API request failed: ${err.response?.statusText || (error as Error).message}`
      );
    }
  }
}

export const AwsLambdaConnector: ConnectorSpec = {
  metadata: {
    id: '.aws_lambda',
    displayName: 'AWS Lambda',
    description: i18n.translate('connectorSpecs.awsLambda.metadata.description', {
      defaultMessage:
        'Invoke AWS Lambda functions, list available functions, and get function details',
    }),
    minimumLicense: 'gold',
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: ['aws_credentials'],
  },

  schema: lazySchema(() =>
    z.object({
      region: z
        .string()
        .min(1)
        .max(30)
        .regex(REGION_PATTERN, 'Must be an AWS region such as us-east-1')
        .describe(
          i18n.translate('connectorSpecs.awsLambda.config.region', {
            defaultMessage: 'AWS Region (e.g., us-east-1, eu-west-1)',
          })
        )
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.awsLambda.config.region.label', {
            defaultMessage: 'AWS Region',
          }),
          placeholder: 'us-east-1',
        }),
    })
  ),

  actions: {
    invoke: {
      isTool: true,
      scope: 'destroy',
      description:
        'Invoke a Lambda function by name or ARN with an optional JSON payload. Use RequestResponse to wait for and return the function result (plus the tail of its execution log), Event to trigger it asynchronously, or DryRun to validate permissions without running it.',
      input: lazySchema(() =>
        z.object({
          functionName: z
            .string()
            .min(1)
            .max(FUNCTION_NAME_MAX_LENGTH)
            .regex(FUNCTION_NAME)
            .describe('Lambda function name or ARN'),
          payload: z.unknown().optional().describe('JSON payload to send to the function'),
          invocationType: z
            .enum(['RequestResponse', 'Event', 'DryRun'])
            .default('RequestResponse')
            .describe('Invocation type: RequestResponse (sync), Event (async), or DryRun'),
          qualifier: z
            .string()
            .min(1)
            .max(QUALIFIER_MAX_LENGTH)
            .regex(QUALIFIER)
            .optional()
            .describe('Function version or alias to invoke'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as {
          functionName: string;
          payload?: unknown;
          invocationType?: 'RequestResponse' | 'Event' | 'DryRun';
          qualifier?: string;
        };

        const path = `/2015-03-31/functions/${encodeURIComponent(
          typedInput.functionName
        )}/invocations`;
        const queryParams: Record<string, string> = {};
        if (typedInput.qualifier) {
          queryParams.Qualifier = typedInput.qualifier;
        }

        const body = typedInput.payload !== undefined ? JSON.stringify(typedInput.payload) : '{}';
        const invocationType = typedInput.invocationType || 'RequestResponse';

        const response = await callLambdaApi(ctx, 'POST', path, queryParams, body, {
          'X-Amz-Invocation-Type': invocationType,
          'X-Amz-Log-Type': 'Tail',
        });

        const logResult = response.headers?.['x-amz-log-result'];
        const functionError = response.headers?.['x-amz-function-error'];

        const result: Record<string, unknown> = {
          statusCode: response.status,
          functionName: typedInput.functionName,
          invocationType,
        };

        if (functionError) {
          result.functionError = functionError;
        }

        if (logResult && typeof logResult === 'string') {
          try {
            result.logResult = atob(logResult);
          } catch {
            result.logResult = logResult;
          }
        }

        if (invocationType === 'Event') {
          result.message = `Function ${typedInput.functionName} invoked asynchronously`;
        } else {
          result.payload = response.data;
        }

        return result;
      },
    },

    listFunctions: {
      isTool: true,
      scope: 'read',
      description:
        'List Lambda functions in the configured region with their name, ARN, runtime, handler, memory, timeout, and last-modified date. Use this to discover function names before calling getFunction or invoke; pass nextMarker from the response as marker to fetch the next page.',
      input: lazySchema(() =>
        z.object({
          maxItems: z
            .number()
            .int()
            .min(1)
            .max(LIST_FUNCTIONS_MAX_ITEMS)
            .optional()
            .describe(`Maximum number of functions to return (1-${LIST_FUNCTIONS_MAX_ITEMS})`),
          marker: z
            .string()
            .max(MARKER_MAX_LENGTH)
            .optional()
            .describe('Pagination token from a previous response'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as {
          maxItems?: number;
          marker?: string;
        };

        const queryParams: Record<string, string> = {};
        if (typedInput.maxItems) {
          queryParams.MaxItems = String(typedInput.maxItems);
        }
        if (typedInput.marker) {
          queryParams.Marker = typedInput.marker;
        }

        const { data } = await callLambdaApi(ctx, 'GET', '/2015-03-31/functions', queryParams);
        const body = data as Record<string, unknown>;

        return {
          functions: ((body.Functions as Array<Record<string, unknown>>) || []).map(
            (fn: Record<string, unknown>) => ({
              functionName: fn.FunctionName,
              functionArn: fn.FunctionArn,
              runtime: fn.Runtime,
              description: fn.Description,
              lastModified: fn.LastModified,
              memorySize: fn.MemorySize,
              timeout: fn.Timeout,
              handler: fn.Handler,
            })
          ),
          nextMarker: body.NextMarker || null,
        };
      },
    },

    getFunction: {
      isTool: true,
      scope: 'read',
      description:
        'Get the configuration of a single Lambda function (ARN, runtime, execution role, handler, timeout, memory, state, and last update status). Use this to inspect a function before invoking it or to check whether a deployment finished.',
      input: lazySchema(() =>
        z.object({
          functionName: z
            .string()
            .min(1)
            .max(FUNCTION_NAME_MAX_LENGTH)
            .regex(FUNCTION_NAME)
            .describe('Lambda function name or ARN'),
          qualifier: z
            .string()
            .min(1)
            .max(QUALIFIER_MAX_LENGTH)
            .regex(QUALIFIER)
            .optional()
            .describe('Function version or alias'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as {
          functionName: string;
          qualifier?: string;
        };

        const path = `/2015-03-31/functions/${encodeURIComponent(typedInput.functionName)}`;
        const queryParams: Record<string, string> = {};
        if (typedInput.qualifier) {
          queryParams.Qualifier = typedInput.qualifier;
        }

        const { data } = await callLambdaApi(ctx, 'GET', path, queryParams);
        const body = data as Record<string, unknown>;

        const config = (body.Configuration as Record<string, unknown>) || {};
        return {
          functionName: config.FunctionName,
          functionArn: config.FunctionArn,
          runtime: config.Runtime,
          role: config.Role,
          handler: config.Handler,
          description: config.Description,
          timeout: config.Timeout,
          memorySize: config.MemorySize,
          lastModified: config.LastModified,
          state: config.State,
          lastUpdateStatus: config.LastUpdateStatus,
        };
      },
    },
  },

  test: {
    handler: async (ctx) => {
      await callLambdaApi(ctx, 'GET', '/2015-03-31/functions', { MaxItems: '1' });
      return {};
    },
    description: i18n.translate('connectorSpecs.awsLambda.test.description', {
      defaultMessage: 'Verifies AWS Lambda API credentials',
    }),
    enabled: true,
  },
};
