/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import type { Owner } from '@kbn/cases-plugin/common/constants/types';
import { canStoreExtractObservablesTrue } from '@kbn/cases-plugin/common/utils/case_settings';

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

type CookieHeader = Record<string, string>;

/**
 * Owners that cannot auto-extract observables (Stack and Observability) are rejected by the
 * server when `extractObservables` is true.
 */
export const getCasePayload = (owner: Owner) => ({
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
