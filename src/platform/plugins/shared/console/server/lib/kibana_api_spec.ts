/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup } from '@kbn/core/server';
import { resolveKibanaDynamicPathParam } from '../../common/constants';
import type { DefinitionUrlParams, EndpointDescription } from '../../common/types';
import type { SpecDefinitionsJson } from '../types';

export type RegisteredRouteInfo = ReturnType<CoreSetup['http']['getRegisteredRoutes']>[number];
type RegisteredRoutePathParameter = NonNullable<RegisteredRouteInfo['pathParams']>[number];
type RegisteredRouteQueryParameter = NonNullable<RegisteredRouteInfo['queryParams']>[number];

const KIBANA_API_NAME = 'kibana';
const FLAG = '__flag__';
const PATH_PARAM_REGEX = /\{([^{}?]+)\??\}/g;

const toPattern = (path: string): string => path.replace(/^\/+/, '');

const extractPathParamNames = (pattern: string): string[] =>
  Array.from(pattern.matchAll(PATH_PARAM_REGEX), ([, name]) => name);

const toUrlComponents = (
  pattern: string,
  pathParams: RegisteredRoutePathParameter[] | undefined
): DefinitionUrlParams | undefined => {
  const urlComponents: DefinitionUrlParams = {};

  if (pathParams) {
    for (const { name, options } of pathParams) {
      if (options && options.length > 0) {
        urlComponents[name] = options;
      }
    }
  }

  for (const paramName of extractPathParamNames(pattern)) {
    if (urlComponents[paramName] !== undefined) {
      continue;
    }
    const dynamicValueType = resolveKibanaDynamicPathParam(pattern, paramName);
    if (dynamicValueType) {
      urlComponents[paramName] = dynamicValueType;
    }
  }

  return Object.keys(urlComponents).length > 0 ? urlComponents : undefined;
};

const toUrlParams = (
  queryParams: RegisteredRouteQueryParameter[] | undefined
): DefinitionUrlParams | undefined => {
  if (!queryParams || queryParams.length === 0) {
    return undefined;
  }

  const urlParams: DefinitionUrlParams = {};
  for (const { name, options, flag } of queryParams) {
    if (flag) {
      urlParams[name] = FLAG;
    } else if (options && options.length > 0) {
      urlParams[name] = options;
    } else {
      urlParams[name] = '';
    }
  }

  return urlParams;
};

export interface KibanaApiSpec extends SpecDefinitionsJson {
  endpoints: Record<string, EndpointDescription>;
}

/**
 * Builds Console autocomplete definitions for the Kibana API from the routes
 * registered with core's HTTP service.
 *
 * Each `(method, pattern)` pair gets its own endpoint entry so query parameters
 * and request-body rules stay scoped to the HTTP method that declared them.
 */
export const buildKibanaApiSpec = (routes: RegisteredRouteInfo[]): KibanaApiSpec => {
  const endpoints: Record<string, EndpointDescription> = {};

  for (const route of routes) {
    const pattern = toPattern(route.path);
    if (!pattern) {
      continue;
    }

    const method = route.method.toUpperCase();
    const endpointId = `${method} ${pattern}`;
    const urlComponents = toUrlComponents(pattern, route.pathParams);
    const urlParams = toUrlParams(route.queryParams);
    const bodyRules =
      route.requestBody && Object.keys(route.requestBody).length > 0
        ? route.requestBody
        : undefined;

    endpoints[endpointId] = {
      patterns: [pattern],
      methods: [method],
      ...(urlComponents ? { url_components: urlComponents } : {}),
      ...(urlParams ? { url_params: urlParams } : {}),
      ...(bodyRules ? { data_autocomplete_rules: bodyRules } : {}),
    };
  }

  return { name: KIBANA_API_NAME, globals: {}, endpoints };
};
