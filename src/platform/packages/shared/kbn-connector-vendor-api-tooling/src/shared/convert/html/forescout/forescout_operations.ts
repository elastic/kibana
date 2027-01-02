/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface ForescoutOperation {
  readonly operationId: string;
  /** The file of the guide's page that documents the operation, such as `endpoints.htm`. */
  readonly page: string;
  readonly method: 'GET' | 'POST';
  /** The path, with the placeholders of the page's URI template (`/api/hosts/ip/{ipv4}`). */
  readonly path: string;
  /** The URI template the page writes for the operation, when it differs from `path`. */
  readonly template?: string;
  /** The URL of the operation's rows in the error table, without a query or a trailing slash. */
  readonly errorRoute: string;
  /**
   * Where the answer has an object of host properties, whose values the page only shows as
   * fragments (`"online": { "timestamp": …, "value": "true" }`) and elides in the example.
   */
  readonly propertyValuesAt?: readonly string[];
}

/** The page that lists the error answers of every route. */
export const FORESCOUT_ERROR_PAGE = 'error-responses.htm';

// The Forescout Web API plugin guide
// (https://docs.forescout.com/eyeextend/eyeextend-web-api-plugin/eyeextend-web-api-plugin/) is a
// MadCap Flare site with a page per transaction: URI templates, a raw HTTP request and a response
// example, and no schema. A page is converted with the operations listed here for it, and a page
// with none is an error, so an operation is added with its page. Only those a connector calls are
// listed.
export const FORESCOUT_OPERATIONS: readonly ForescoutOperation[] = [
  {
    operationId: 'login',
    page: 'restful-web-service-interaction.htm',
    method: 'POST',
    path: '/api/login',
    errorRoute: '/api/login',
  },
  {
    operationId: 'listHosts',
    page: 'endpoints.htm',
    method: 'GET',
    path: '/api/hosts',
    errorRoute: '/api/hosts',
  },
  {
    operationId: 'getHostByIp',
    page: 'web-service-retrieve.htm',
    method: 'GET',
    path: '/api/hosts/ip/{ipv4}',
    errorRoute: '/api/hosts/ip',
    propertyValuesAt: ['host', 'fields'],
  },
  {
    operationId: 'getHostByMac',
    page: 'web-service-retrieve.htm',
    method: 'GET',
    path: '/api/hosts/mac/{mac}',
    errorRoute: '/api/hosts/mac',
    propertyValuesAt: ['host', 'fields'],
  },
  {
    // The guide writes the object-ID route two ways: `/api/hosts/{obj_ID}` on the retrieve page,
    // and `/api/hosts/id/` in the error table, whose rows are the errors of this lookup. Forescout
    // answers on the latter, which connectors call, so the operation is served there.
    operationId: 'getHostByObjectId',
    page: 'web-service-retrieve.htm',
    method: 'GET',
    path: '/api/hosts/id/{obj_ID}',
    template: '/api/hosts/{obj_ID}',
    errorRoute: '/api/hosts/id',
    propertyValuesAt: ['host', 'fields'],
  },
  {
    operationId: 'listPolicies',
    page: 'web-service-retrieve-policy.htm',
    method: 'GET',
    path: '/api/policies',
    errorRoute: '/api/policies',
  },
  {
    operationId: 'listHostFields',
    page: 'retrieve-indexs.htm',
    method: 'GET',
    path: '/api/hostfields',
    errorRoute: '/api/hostfields',
  },
];
