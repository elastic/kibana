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

interface FetchFeaturePrivilegesOptions {
  /**
   * Defaults to `true`, the license-filtered map Kibana registers with Elasticsearch, which is what
   * roles receive: below Gold it has no sub-feature privileges. `false` lifts only that Gold gate:
   * a sub-feature privilege with its own `minimumLicense` is still left out below that license, so
   * the map is not license-independent in general. No `siem*` privilege sets one.
   */
  respectLicenseLevel?: boolean;
}

/**
 * Fetches every feature privilege with its actions.
 *
 * `siem_deprecated_ui_actions.spec.ts` checks the `ui:` actions legacy roles receive, so it keeps
 * the license-filtered default. `siem_deprecated_app_api_actions.spec.ts` pins the registered
 * definitions, which must not depend on the license the test cluster runs with, so it passes
 * `respectLicenseLevel: false`.
 */
export const fetchFeaturePrivileges = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  { respectLicenseLevel = true }: FetchFeaturePrivilegesOptions = {}
): Promise<FeaturePrivileges> => {
  const query = respectLicenseLevel
    ? 'includeActions=true'
    : 'includeActions=true&respectLicenseLevel=false';
  const response = await apiClient.get(`api/security/privileges?${query}`, {
    headers: { ...headers, 'kbn-xsrf': 'true', ...PUBLIC_API_HEADERS },
    responseType: 'json',
  });

  expect(response).toHaveStatusCode(200);

  return (response.body as { features: FeaturePrivileges }).features;
};
