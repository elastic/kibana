/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { InternalSecurityServiceStart } from './internal_contracts';
import { CoreSecurityRouteHandlerContext } from './security_route_handler_context';

describe('CoreSecurityRouteHandlerContext', () => {
  it('binds authc.getCurrentUser and authc.getPrincipal to the context request', () => {
    const request = httpServerMock.createKibanaRequest();
    const principal = { type: 'user' as const, username: 'jdoe' };
    const getCurrentUser = jest.fn().mockReturnValue(null);
    const getPrincipal = jest.fn().mockReturnValue(principal);
    // Only the members the `authc` getter touches are needed.
    const securityStart = {
      authc: { getCurrentUser, getPrincipal, apiKeys: { uiam: null } },
    } as unknown as InternalSecurityServiceStart;

    const context = new CoreSecurityRouteHandlerContext(securityStart, request);

    expect(context.authc.getCurrentUser()).toBeNull();
    expect(getCurrentUser).toHaveBeenCalledWith(request);

    expect(context.authc.getPrincipal()).toBe(principal);
    expect(getPrincipal).toHaveBeenCalledWith(request);
  });

  it('binds authc.uiam.getEphemeralTokenHeaders to the context request', async () => {
    const request = httpServerMock.createKibanaRequest();
    const headers = {
      authorization: 'Bearer essu_ephemeral-token',
      'x-client-authentication': 'Assertion some-assertion',
    };
    const getEphemeralTokenHeaders = jest.fn().mockResolvedValue(headers);
    const securityStart = {
      authc: { apiKeys: { uiam: null }, uiam: { getEphemeralTokenHeaders } },
    } as unknown as InternalSecurityServiceStart;

    const context = new CoreSecurityRouteHandlerContext(securityStart, request);

    await expect(context.authc.uiam?.getEphemeralTokenHeaders()).resolves.toBe(headers);
    expect(getEphemeralTokenHeaders).toHaveBeenCalledWith(request);
  });

  it('exposes no authc.uiam when UIAM authentication is not available', () => {
    const securityStart = {
      authc: { apiKeys: { uiam: null }, uiam: null },
    } as unknown as InternalSecurityServiceStart;

    const context = new CoreSecurityRouteHandlerContext(
      securityStart,
      httpServerMock.createKibanaRequest()
    );

    expect(context.authc.uiam).toBeNull();
  });

  it('binds authz.uiam.canViewBillingDetails to the context request', async () => {
    const request = httpServerMock.createKibanaRequest();
    const canViewBillingDetails = jest.fn().mockResolvedValue(true);
    const securityStart = {
      authz: { uiam: { canViewBillingDetails } },
    } as unknown as InternalSecurityServiceStart;

    const context = new CoreSecurityRouteHandlerContext(securityStart, request);

    const { authz } = context;
    await expect(authz.uiam?.canViewBillingDetails()).resolves.toBe(true);
    expect(canViewBillingDetails).toHaveBeenCalledWith(request);
    expect(context.authz).toBe(authz);
  });

  it('binds authz.uiam.canInviteOrganizationMembers to the context request', async () => {
    const request = httpServerMock.createKibanaRequest();
    const canInviteOrganizationMembers = jest.fn().mockResolvedValue(false);
    const securityStart = {
      authz: { uiam: { canInviteOrganizationMembers } },
    } as unknown as InternalSecurityServiceStart;

    const context = new CoreSecurityRouteHandlerContext(securityStart, request);

    const { authz } = context;
    await expect(authz.uiam?.canInviteOrganizationMembers()).resolves.toBe(false);
    expect(canInviteOrganizationMembers).toHaveBeenCalledWith(request);
    expect(context.authz).toBe(authz);
  });

  it('exposes authz.uiam as null when UIAM is not configured', () => {
    const request = httpServerMock.createKibanaRequest();
    const securityStart = { authz: { uiam: null } } as unknown as InternalSecurityServiceStart;

    const context = new CoreSecurityRouteHandlerContext(securityStart, request);

    expect(context.authz.uiam).toBeNull();
  });
});
