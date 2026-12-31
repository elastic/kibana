/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, ApiClientResponse } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { Owner } from '../../../../common/constants/types';
import { canStoreExtractObservablesTrue } from '../../../../common/utils/case_settings';

export const PUBLIC_API_HEADERS = { 'kbn-xsrf': 'scout' };
export const INTERNAL_API_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
};

export const CASES_URL = 'api/cases';
export const getDeleteCasesUrl = (caseIds: string[]): string =>
  `${CASES_URL}?ids=${encodeURIComponent(JSON.stringify(caseIds))}`;

export const SUGGEST_USER_PROFILES_URL = 'internal/cases/_suggest_user_profiles';
export const BULK_GET_USER_PROFILES_URL = 'internal/security/user_profile/_bulk_get';

export type CookieHeader = Record<string, string>;

interface CasePayload {
  title: string;
  description: string;
  tags: string[];
  severity: 'low';
  connector: { id: string; name: string; type: string; fields: null };
  settings: { syncAlerts: boolean; extractObservables: boolean };
  owner: Owner;
  assignees: Array<{ uid: string }>;
}

/**
 * Owners that cannot auto-extract observables (Stack and Observability) are rejected by the
 * server when `extractObservables` is true.
 */
export const getCasePayload = (owner: Owner): CasePayload => ({
  title: 'Super Bad Security Issue',
  description: 'This is a brand new case of a bad meanie defacing data',
  tags: ['defacement'],
  severity: 'low' as const,
  connector: { id: 'none', name: 'none', type: '.none', fields: null },
  settings: { syncAlerts: true, extractObservables: canStoreExtractObservablesTrue(owner) },
  owner,
  assignees: [],
});

/**
 * Returns the username and profile uid of the user that owns the session cookie.
 */
export const getCurrentUser = async (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader
): Promise<{ username: string; profileUid: string }> => {
  const response = await apiClient.get('internal/security/me', {
    headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
  expect(response).toHaveStatusCode(200);
  return { username: response.body.username, profileUid: response.body.profile_uid };
};

interface CaseUpdate {
  id: string;
  version: string;
  status?: string;
  assignees?: Array<{ uid: string }>;
}

/** Sends a single-case PATCH as the owner of the session cookie. */
export const patchCase = (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader,
  caseUpdate: CaseUpdate
): Promise<ApiClientResponse> =>
  apiClient.patch(CASES_URL, {
    headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
    body: { cases: [caseUpdate] },
    responseType: 'json',
  });

/** Adds a user comment to a case as the owner of the session cookie. */
export const addComment = (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader,
  caseId: string,
  owner: Owner
): Promise<ApiClientResponse> =>
  apiClient.post(`${CASES_URL}/${caseId}/comments`, {
    headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
    body: { comment: 'test', owner, type: 'user' },
    responseType: 'json',
  });

/** Reads a single case as the owner of the session cookie. */
export const getCase = (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader,
  caseId: string
): Promise<ApiClientResponse> =>
  apiClient.get(`${CASES_URL}/${caseId}`, {
    headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
