/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { apiTest } from '../fixtures';
import { EXPECTED_DEPRECATED_SIEM_APP_API_ACTIONS } from '../fixtures/deprecated_siem_app_api_actions';
import {
  DEPRECATED_SIEM_FEATURE_IDS,
  fetchFeaturePrivileges,
} from '../fixtures/feature_privileges';

/**
 * `replacedBy` copies only `ui:` actions onto the current feature version, so a user holding a
 * deprecated `siem` privilege still reaches the app and its APIs through the `app:` and `api:`
 * actions registered on that deprecated version itself. `siem_deprecated_ui_actions.spec.ts`
 * covers the `ui:` side; this spec pins the rest on ESS, for the same deprecated versions. Serverless
 * is pinned by the `composite features` FTR snapshot in
 * `x-pack/solutions/security/test/serverless/api_integration/test_suites/platform_security/authorization.ts`.
 *
 * Lists are exact, taken from a stateful run, and live in
 * `../fixtures/deprecated_siem_app_api_actions.ts`. Sub-feature privileges match the serverless
 * snapshot on every version. The top-level privileges differ in two ways:
 * - serverless composes Discover, Dashboards, Lens, Maps and Visualize into them;
 * - on ESS, for `siem` to `siemV3`, `security_solution_ess` `product_features_extensions.ts` adds
 *   endpoint exceptions API actions directly to the top-level `all` (`showEndpointExceptions` and
 *   `crudEndpointExceptions`) and `read` (`showEndpointExceptions` and `lists-summary`), for
 *   compatibility with the ESS releases where endpoint exceptions came with those privileges. The
 *   actions therefore also reach `minimal_all` and `minimal_read`, which is where ESS differs from
 *   serverless.
 *
 * Those versions also still register the `endpoint_exceptions_all` and `endpoint_exceptions_read`
 * sub-feature privileges. The extension does not compose them into the top-level privileges: they
 * are separate grants, and the pin keeps both.
 *
 * The versions and the request (`fetchFeaturePrivileges`) are shared with
 * `siem_deprecated_ui_actions.spec.ts` through `../fixtures/feature_privileges.ts`. Unlike that
 * spec, this one passes `respectLicenseLevel: false`, so it pins the registered definitions: with
 * the default, a license below Gold drops every sub-feature privilege from the response.
 * Order is not part of the contract, so both sides are sorted before comparing.
 */

/**
 * What the `siem` v1–v4 roles of the endpoint list RBAC Cypress specs (`hosts_exist` and
 * `policies_exist`) need to load the Endpoints page and fetch the Fleet package and agent policies:
 * app and API access, the endpoint list routes, and the policy management actions Fleet checks
 * through `ENDPOINT_PRIVILEGES` (`fleet/common/constants/authz.ts`). Already covered by the exact
 * pin; asserted on their own so that whoever edits the pin sees these drop by name.
 */
const ENDPOINT_LIST_REQUIRED_ACTIONS: Record<string, string[]> = {
  all: ['app:securitySolution', 'api:securitySolution'],
  endpoint_list_all: [
    'api:securitySolution-readEndpointList',
    'api:securitySolution-writeEndpointList',
  ],
  policy_management_read: ['api:securitySolution-readPolicyManagement'],
  policy_management_all: [
    'api:securitySolution-readPolicyManagement',
    'api:securitySolution-writePolicyManagement',
  ],
};

const isAppOrApiAction = (action: string): boolean =>
  action.startsWith('app:') || action.startsWith('api:');

const sortedAppApiActions = (privileges: Record<string, string[]>): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(privileges).map(([privilegeId, actions]) => [
      privilegeId,
      actions.filter(isAppOrApiAction).sort(),
    ])
  );

const sortedValues = (privileges: Record<string, string[]>): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(privileges).map(([privilegeId, actions]) => [privilegeId, [...actions].sort()])
  );

apiTest.describe(
  'deprecated `siem` versions keep their app: and api: actions',
  { tag: [...tags.stateful.classic] },
  () => {
    // The privileges route serves any authenticated user, so a viewer key keeps the suite from
    // passing if the route ever becomes admin-only by mistake.
    let apiKeyHeader: Record<string, string>;

    apiTest.beforeAll(async ({ requestAuth }) => {
      ({ apiKeyHeader } = await requestAuth.getApiKeyForViewer());
    });

    for (const featureId of DEPRECATED_SIEM_FEATURE_IDS) {
      apiTest(
        `pins the app: and api: actions of every ${featureId} privilege`,
        async ({ apiClient }) => {
          const features = await fetchFeaturePrivileges(apiClient, apiKeyHeader, {
            respectLicenseLevel: false,
          });
          const privileges = features[featureId];
          expect(privileges).toBeDefined();
          const expected = EXPECTED_DEPRECATED_SIEM_APP_API_ACTIONS[featureId];
          // A version added to DEPRECATED_SIEM_FEATURE_IDS needs a pin of its own.
          expect(expected).toBeDefined();
          const actual = sortedAppApiActions(privileges);

          // Guards against a vacuous pass: the feature must still register privileges, and none of
          // them may lose every app: and api: action, which the exact comparison would only report
          // as a diff to an empty list.
          expect(Object.keys(actual).length).toBeGreaterThan(0);
          expect(
            Object.entries(actual)
              .filter(([, actions]) => actions.length === 0)
              .map(([privilegeId]) => privilegeId)
          ).toStrictEqual([]);

          expect(actual).toStrictEqual(sortedValues(expected));
        }
      );
    }

    apiTest(
      'keeps the actions the endpoint list relies on in every deprecated version',
      async ({ apiClient }) => {
        const features = await fetchFeaturePrivileges(apiClient, apiKeyHeader, {
          respectLicenseLevel: false,
        });

        const missing = DEPRECATED_SIEM_FEATURE_IDS.flatMap((featureId) =>
          Object.entries(ENDPOINT_LIST_REQUIRED_ACTIONS).flatMap(([privilegeId, required]) =>
            required
              .filter((action) => !(features[featureId]?.[privilegeId] ?? []).includes(action))
              .map((action) => `${featureId}.${privilegeId} no longer grants ${action}`)
          )
        );

        expect(missing).toStrictEqual([]);
      }
    );
  }
);
