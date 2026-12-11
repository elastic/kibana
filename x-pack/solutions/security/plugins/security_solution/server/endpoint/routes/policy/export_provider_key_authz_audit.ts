/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpServiceSetup, KibanaRequest } from '@kbn/core/server';
import type { AuditLogger } from '@kbn/security-plugin-types-server';
import { EXPORT_PROVIDER_KEY_ROUTE } from '../../../../common/endpoint/constants';
import { createKeySetFailureAuditEvent } from './export_provider_key';

interface ExportProviderKeyAuthorizationRequest {
  authzResult?: Record<string, boolean>;
  route: { method: string; routePath?: string };
}

/**
 * Matches a set key request that core rejected for a missing Kibana privilege, before the route
 * ran. A denial by the route's own authz check has `authzResult` set and is audited by the route.
 */
export const isExportProviderKeyAuthorizationFailure = (
  request: ExportProviderKeyAuthorizationRequest,
  statusCode: number
): boolean =>
  statusCode === 403 &&
  request.authzResult === undefined &&
  request.route.method === 'put' &&
  request.route.routePath === EXPORT_PROVIDER_KEY_ROUTE;

/**
 * Registers an on-pre-response hook auditing set key requests core rejected before the route ran.
 * The event has no ids: core builds the request without the route's schemas, so `request.params`
 * is empty at this point.
 */
export const registerExportProviderKeyAuthorizationAudit = ({
  http,
  getAuditLogger,
}: {
  http: Pick<HttpServiceSetup, 'registerOnPreResponse'>;
  getAuditLogger: (request: KibanaRequest) => AuditLogger | undefined;
}): void => {
  http.registerOnPreResponse((request, preResponse, toolkit) => {
    if (isExportProviderKeyAuthorizationFailure(request, preResponse.statusCode)) {
      getAuditLogger(request)?.log(
        createKeySetFailureAuditEvent({
          ids: undefined,
          keyId: undefined,
          error: new Error('Missing the Kibana privilege required to set export provider keys'),
        })
      );
    }

    return toolkit.next();
  });
};
