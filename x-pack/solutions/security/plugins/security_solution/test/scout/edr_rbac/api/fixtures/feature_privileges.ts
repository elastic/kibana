/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SECURITY_FEATURE_ID_V1,
  SECURITY_FEATURE_ID_V2,
  SECURITY_FEATURE_ID_V3,
  SECURITY_FEATURE_ID_V4,
} from '@kbn/security-solution-features/constants';
import type { ApiClientFixture } from '@kbn/scout-security';
import { PUBLIC_API_HEADERS } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';

/**
 * The `siem` versions deprecated as of `SECURITY_FEATURE_ID_V5`, shared by the deprecated `siem`
 * specs so they cover the same versions.
 *
 * Deliberately pinned rather than derived. When a newer version lands and these are repointed at
 * it, `siem_deprecated_ui_actions.spec.ts` fails until `SECURITY_FEATURE_ID_V5` is added here and
 * its comparison target is bumped. That failure is the intended signal to whoever bumps the
 * version, not a regression. Adding the version here then makes
 * `siem_deprecated_app_api_actions.spec.ts` require a pin for it as well.
 */
export const DEPRECATED_SIEM_FEATURE_IDS = [
  SECURITY_FEATURE_ID_V1,
  SECURITY_FEATURE_ID_V2,
  SECURITY_FEATURE_ID_V3,
  SECURITY_FEATURE_ID_V4,
];

/** Feature ID to privilege ID to the actions that privilege grants. */
export type FeaturePrivileges = Record<string, Record<string, string[]>>;

/**
 * Fetches every registered feature privilege with its actions.
 *
 * `respectLicenseLevel=false` makes the response cover the registered definitions: with the
 * default, a license below Gold drops every sub-feature privilege from it. The specs pin the
 * definitions, so what they check must not depend on the license the test cluster runs with.
 */
export const fetchFeaturePrivileges = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>
): Promise<FeaturePrivileges> => {
  const response = await apiClient.get(
    'api/security/privileges?includeActions=true&respectLicenseLevel=false',
    {
      headers: { ...headers, 'kbn-xsrf': 'true', ...PUBLIC_API_HEADERS },
      responseType: 'json',
    }
  );

  expect(response).toHaveStatusCode(200);

  return (response.body as { features: FeaturePrivileges }).features;
};
