/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FieldValue } from '@elastic/elasticsearch/lib/api/types';
import type { ToolHandlerFn } from '@kbn/agent-builder-server';
import {
  applyFrozenTierExclusion,
  interpolateEsqlQuery,
} from '@kbn/agent-builder-genai-utils/tools/utils';
import type { EsqlToolParamValue } from '@kbn/agent-builder-common';
import { type EsqlToolConfig, ToolResultType } from '@kbn/agent-builder-common';
import { getToolResultId } from '@kbn/agent-builder-server/tools';

/**
 * Resolves parameter values by applying defaults for missing parameters.
 * @param paramDefinitions - The parameter definitions from the tool configuration
 * @param providedParams - The parameters provided by the LLM
 * @returns Resolved parameters with defaults applied
 */
export const resolveToolParameters = (
  paramDefinitions: EsqlToolConfig['params'],
  providedParams: Record<string, EsqlToolParamValue>
): Record<string, EsqlToolParamValue | null> => {
  return Object.keys(paramDefinitions).reduce(
    (acc, paramName) => {
      const param = paramDefinitions[paramName];
      const providedValue = providedParams[paramName];

      if (providedValue !== undefined) {
        // LLM provided a value, use it
        acc[paramName] = providedValue;
      } else if (param.optional && param.defaultValue !== undefined) {
        // LLM didn't provide a value, but we have a default
        acc[paramName] = param.defaultValue;
      } else {
        // No value provided and no default, use null
        acc[paramName] = null;
      }

      return acc;
    },
    {} as Record<string, EsqlToolParamValue | null>
  );
};

export const createHandler = (
  configuration: EsqlToolConfig
): ToolHandlerFn<Record<string, unknown>> => {
  return async (params, { esClient, toolQueryTimeoutMs }) => {
    const client = esClient.asCurrentUser;

    // Apply default values for parameters that weren't provided by the LLM
    const resolvedParams = resolveToolParameters(
      configuration.params,
      params as Record<string, EsqlToolParamValue>
    );

    // Validate that all required parameters have values
    const missingRequiredParams = Object.entries(configuration.params)
      .filter(
        ([paramName, definition]) => !definition.optional && resolvedParams[paramName] === null
      )
      .map(([paramName]) => paramName);

    if (missingRequiredParams.length > 0) {
      throw new Error(`Missing required ESQL tool parameters: ${missingRequiredParams.join(', ')}`);
    }

    // Filter out null params — they represent optional parameters that weren't provided.
    // Elasticsearch cannot handle null parameter values in ES|QL queries.
    const paramArray = Object.entries(resolvedParams)
      .filter(([, value]) => value !== null)
      .map(([param, value]) => ({ [param]: value }));

    const filter = applyFrozenTierExclusion(undefined, configuration.include_frozen);

    const esqlRequest = {
      query: configuration.query,
      ...(filter ? { filter } : {}),
      // TODO: wait until client is fixed: https://github.com/elastic/elasticsearch-specification/issues/5083
      ...(paramArray.length > 0 ? { params: paramArray as unknown as FieldValue[] } : {}),
    };
    // The space setting replaces the deployment's request timeout for this query only.
    const result =
      toolQueryTimeoutMs !== undefined
        ? await client.esql.query(esqlRequest, { requestTimeout: toolQueryTimeoutMs })
        : await client.esql.query(esqlRequest);

    // need the interpolated query to return in the results / to display in the UI
    const interpolatedQuery = interpolateEsqlQuery(configuration.query, resolvedParams);

    return {
      results: [
        {
          type: ToolResultType.query,
          data: {
            esql: interpolatedQuery,
          },
        },
        {
          tool_result_id: getToolResultId(),
          type: ToolResultType.esqlResults,
          data: {
            source: 'esql',
            query: interpolatedQuery,
            columns: result.columns,
            values: result.values,
          },
        },
      ],
    };
  };
};
