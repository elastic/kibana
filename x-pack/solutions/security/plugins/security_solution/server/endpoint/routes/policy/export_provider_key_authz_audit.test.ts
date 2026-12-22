/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, OnPreResponseHandler } from '@kbn/core/server';
import { httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { EXPORT_PROVIDER_KEY_ROUTE } from '../../../../common/endpoint/constants';
import {
  isExportProviderKeyAuthorizationFailure,
  registerExportProviderKeyAuthorizationAudit,
} from './export_provider_key_authz_audit';

describe('isExportProviderKeyAuthorizationFailure', () => {
  const route = { method: 'put', routePath: EXPORT_PROVIDER_KEY_ROUTE };

  it('matches a 403 of the set key route before route authorization ran', () => {
    expect(isExportProviderKeyAuthorizationFailure({ route }, 403)).toBe(true);
  });

  it('does not match a denial by the route authz check', () => {
    expect(
      isExportProviderKeyAuthorizationFailure(
        { route, authzResult: { securitySolution: true } },
        403
      )
    ).toBe(false);
  });

  it.each([200, 400, 401])('does not match status %s', (statusCode) => {
    expect(isExportProviderKeyAuthorizationFailure({ route }, statusCode)).toBe(false);
  });

  it('does not match other routes or methods', () => {
    expect(
      isExportProviderKeyAuthorizationFailure({ route: { ...route, routePath: '/other' } }, 403)
    ).toBe(false);
    expect(
      isExportProviderKeyAuthorizationFailure({ route: { ...route, method: 'get' } }, 403)
    ).toBe(false);
    expect(isExportProviderKeyAuthorizationFailure({ route: { method: 'put' } }, 403)).toBe(false);
  });
});

describe('registerExportProviderKeyAuthorizationAudit', () => {
  const setup = () => {
    const auditLogger = auditLoggerMock.create();
    const registerOnPreResponse = jest.fn();

    registerExportProviderKeyAuthorizationAudit({
      http: { registerOnPreResponse },
      getAuditLogger: () => auditLogger,
    });

    const hook: OnPreResponseHandler = registerOnPreResponse.mock.calls[0][0];
    const toolkit = httpServiceMock.createOnPreResponseToolkit();
    const run = (request: KibanaRequest, statusCode: number) =>
      hook(request, { statusCode }, toolkit);

    return { auditLogger, toolkit, run };
  };

  const createRequest = (routePath: string): KibanaRequest =>
    httpServerMock.createKibanaRequest({
      method: 'put',
      path: '/internal/api/endpoint/policy/policy-1/export_providers/provider-1/key',
      routePath,
      body: { account_key: 'secret' },
    });

  it('logs one failure event without ids or request data', async () => {
    const { auditLogger, toolkit, run } = setup();

    await run(createRequest(EXPORT_PROVIDER_KEY_ROUTE), 403);

    expect(auditLogger.log).toHaveBeenCalledTimes(1);
    expect(auditLogger.log).toHaveBeenCalledWith({
      message:
        'Failed attempt to set the storage account key of an export provider in an Elastic Defend policy',
      event: {
        action: 'endpoint_export_provider_key_set',
        category: ['database'],
        type: ['creation'],
        outcome: 'failure',
      },
      error: {
        code: 'Error',
        message: 'Missing the Kibana privilege required to set export provider keys',
      },
    });
    expect(toolkit.next).toHaveBeenCalledTimes(1);
  });

  it('does not log other responses and always continues', async () => {
    const { auditLogger, toolkit, run } = setup();

    await run(createRequest(EXPORT_PROVIDER_KEY_ROUTE), 200);
    await run(createRequest('/other'), 403);

    expect(auditLogger.log).not.toHaveBeenCalled();
    expect(toolkit.next).toHaveBeenCalledTimes(2);
  });
});
