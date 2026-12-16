/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import type { PublicMethodsOf } from '@kbn/utility-types';

import {
  createUiamEphemeralTokenForRequest,
  readUiamSessionAccessToken,
} from './authentication_service';
import type { Session } from '../session_management';
import { sessionMock } from '../session_management/session.mock';

const request = { isFakeRequest: false } as KibanaRequest;
const sessionUser = () => mockAuthenticatedUser({ http_authentication_scheme: null });

describe('readUiamSessionAccessToken', () => {
  it('reports a missing session', async () => {
    const session = {
      get: jest.fn().mockResolvedValue({ value: null }),
    } as unknown as PublicMethodsOf<Session>;

    await expect(readUiamSessionAccessToken(session, request)).resolves.toEqual({
      status: 'unauthenticated',
    });
  });

  it('reports a session that has no UIAM access token', async () => {
    const session = {
      get: jest.fn().mockResolvedValue({
        value: sessionMock.createValue({ state: { accessToken: 'not-a-uiam-token' } }),
      }),
    } as unknown as PublicMethodsOf<Session>;

    await expect(readUiamSessionAccessToken(session, request)).resolves.toEqual({
      status: 'missing',
    });
  });

  it('returns the UIAM session access token', async () => {
    const session = {
      get: jest.fn().mockResolvedValue({
        value: sessionMock.createValue({
          state: { accessToken: 'essu_session_token', refreshToken: 'essu_refresh' },
        }),
      }),
    } as unknown as PublicMethodsOf<Session>;

    await expect(readUiamSessionAccessToken(session, request)).resolves.toEqual({
      status: 'present',
      accessToken: 'essu_session_token',
    });
  });
});

describe('createUiamEphemeralTokenForRequest', () => {
  it('mints an ephemeral token and does not return the session access token', async () => {
    const session = {
      get: jest.fn().mockResolvedValue({
        value: sessionMock.createValue({
          state: { accessToken: 'essu_session_token', refreshToken: 'essu_refresh' },
        }),
      }),
    } as unknown as PublicMethodsOf<Session>;
    const uiam = {
      exchangeSessionAccessToken: jest.fn().mockResolvedValue('essu_ephemeral_token'),
      createProvenanceAssertion: jest.fn().mockReturnValue('Assertion signed-jwt'),
    };

    await expect(
      createUiamEphemeralTokenForRequest(session, uiam, request, () => sessionUser())
    ).resolves.toEqual({
      status: 'present',
      token: 'essu_ephemeral_token',
      clientAuthentication: 'Assertion signed-jwt',
    });
    expect(uiam.exchangeSessionAccessToken).toHaveBeenCalledWith('essu_session_token');
    expect(uiam.createProvenanceAssertion).toHaveBeenCalledWith('essu_ephemeral_token');
  });

  it('does not call UIAM when the request has no session', async () => {
    const session = {
      get: jest.fn().mockResolvedValue({ value: null }),
    } as unknown as PublicMethodsOf<Session>;
    const uiam = {
      exchangeSessionAccessToken: jest.fn(),
      createProvenanceAssertion: jest.fn(),
    };

    await expect(
      createUiamEphemeralTokenForRequest(session, uiam, request, () => sessionUser())
    ).resolves.toEqual({
      status: 'unauthenticated',
    });
    expect(uiam.exchangeSessionAccessToken).not.toHaveBeenCalled();
  });

  it('does not read the session when the request authenticated with an HTTP credential', async () => {
    const session = {
      get: jest.fn(),
    } as unknown as PublicMethodsOf<Session>;
    const uiam = {
      exchangeSessionAccessToken: jest.fn(),
      createProvenanceAssertion: jest.fn(),
    };

    await expect(
      createUiamEphemeralTokenForRequest(session, uiam, request, () =>
        mockAuthenticatedUser({ http_authentication_scheme: 'bearer' })
      )
    ).resolves.toEqual({ status: 'unauthenticated' });
    expect(session.get).not.toHaveBeenCalled();
    expect(uiam.exchangeSessionAccessToken).not.toHaveBeenCalled();
  });

  it('rejects an exchange that returns the session access token', async () => {
    const session = {
      get: jest.fn().mockResolvedValue({
        value: sessionMock.createValue({
          state: { accessToken: 'essu_session_token', refreshToken: 'essu_refresh' },
        }),
      }),
    } as unknown as PublicMethodsOf<Session>;
    const uiam = {
      exchangeSessionAccessToken: jest.fn().mockResolvedValue('essu_session_token'),
      createProvenanceAssertion: jest.fn(),
    };

    await expect(
      createUiamEphemeralTokenForRequest(session, uiam, request, () => sessionUser())
    ).rejects.toThrow('UIAM did not return an ephemeral token');
    expect(uiam.createProvenanceAssertion).not.toHaveBeenCalled();
  });
});
