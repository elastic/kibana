/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  deriveInternalCallerAttestation,
  deriveUiamAttestationKey,
  HTTPAuthorizationHeader,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import {
  MOCK_IDP_UIAM_KIBANA_ENCRYPTION_KEY,
  MOCK_IDP_UIAM_ORG_ADMIN_API_KEY,
} from '@kbn/mock-idp-utils';
import type { ApiClientFixture, CookieHeader } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { COMMON_HEADERS } from '../fixtures/constants';

/** A UIAM API key a test granted, with the secret that uses and revokes it. */
export interface UiamApiKey {
  id: string;
  apiKey: string;
}

/** Authenticates a request with the external key the Mock IdP seeds for the organization. */
export const EXTERNAL_UIAM_KEY_HEADERS = {
  Authorization: `ApiKey ${MOCK_IDP_UIAM_ORG_ADMIN_API_KEY}`,
};

/** Headers that authenticate a real request with an internal key, as Kibana's loopback callers do. */
export const internalUiamKeyHeaders = (apiKey: string): Record<string, string> => {
  const credential = new HTTPAuthorizationHeader('ApiKey', apiKey);
  return {
    Authorization: credential.toString(),
    [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
      deriveUiamAttestationKey(MOCK_IDP_UIAM_KIBANA_ENCRYPTION_KEY),
      credential
    ),
  };
};

/** Grants an internal key from the session, so the key is created by the session's user. */
export const grantInternalUiamKey = async ({
  apiClient,
  cookieHeader,
  name,
}: {
  apiClient: ApiClientFixture;
  cookieHeader: CookieHeader;
  name: string;
}): Promise<UiamApiKey> => {
  const response = await apiClient.post<{ id: string; api_key: string }>(
    'test_endpoints/uiam/api_keys/_grant',
    {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      responseType: 'json',
      body: { name },
    }
  );
  expect(response).toHaveStatusCode(200);
  const { id, api_key: apiKey } = response.body;
  return { id, apiKey };
};

/** Revokes a key with itself: UIAM only lets a key revoke itself. */
export const revokeUiamKey = async (
  apiClient: ApiClientFixture,
  { id, apiKey }: UiamApiKey
): Promise<void> => {
  const response = await apiClient.post<{ error_count: number }>(
    'test_endpoints/uiam/api_keys/_invalidate',
    {
      headers: COMMON_HEADERS,
      responseType: 'json',
      body: { id, authcScheme: 'ApiKey', credential: apiKey },
    }
  );
  expect(response).toHaveStatusCode(200);
  expect(response.body.error_count).toBe(0);
};

/** The profile ID a request authenticated by the key resolves to. */
export const getUiamKeyProfileId = async (
  apiClient: ApiClientFixture,
  apiKey: string
): Promise<string> => {
  const response = await apiClient.post<{ inProcess: { profileId: string | null } }>(
    'test_endpoints/self_client/fake_request_profile',
    {
      headers: COMMON_HEADERS,
      responseType: 'json',
      body: { apiKey },
    }
  );
  expect(response).toHaveStatusCode(200);
  const { profileId } = response.body.inProcess;
  if (!profileId) {
    throw new Error('The key resolves to no profile ID');
  }
  return profileId;
};
