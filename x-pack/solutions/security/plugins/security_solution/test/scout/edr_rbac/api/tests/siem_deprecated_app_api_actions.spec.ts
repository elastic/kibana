/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_FEATURE_ID_V1 } from '@kbn/security-solution-features/constants';
import type { ApiClientFixture } from '@kbn/scout-security';
import { PUBLIC_API_HEADERS, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { apiTest } from '../fixtures';

/**
 * `replacedBy` copies only `ui:` actions onto the current feature version, so a user holding a
 * deprecated `siem` privilege still reaches the app and its APIs through the `app:` and `api:`
 * actions registered on `siem` itself. `siem_deprecated_ui_actions.spec.ts` covers the `ui:` side;
 * this spec pins the rest on ESS. Serverless is pinned by the `composite features` FTR snapshot in
 * `x-pack/solutions/security/test/serverless/api_integration/test_suites/platform_security/authorization.ts`.
 *
 * Lists are exact and taken from a stateful run. They differ from the serverless snapshot only on
 * the top-level privileges: serverless composes Discover, Dashboards, Lens, Maps and Visualize
 * into them, while ESS composes the endpoint exceptions sub-feature into `minimal_all` and
 * `minimal_read` (which is also where `minimal_read` gets `api:lists-summary`) through
 * `security_solution_ess` `product_features_extensions.ts`. Order is not part of the contract, so
 * both sides are sorted before comparing.
 */
const EXPECTED_APP_API_ACTIONS: Record<string, string[]> = {
  all: [
    'api:alerts-all',
    'api:alerts-read',
    'api:bulkGetUserProfiles',
    'api:cloud-security-posture-all',
    'api:cloud-security-posture-read',
    'api:exceptions-all',
    'api:exceptions-read',
    'api:initialize-security-solution',
    'api:lists-all',
    'api:lists-read',
    'api:lists-summary',
    'api:notes_read',
    'api:notes_write',
    'api:rac',
    'api:rules-all',
    'api:rules-read',
    'api:securitySolution',
    'api:securitySolution-crudEndpointExceptions',
    'api:securitySolution-entity-analytics',
    'api:securitySolution-entity-analytics-manage',
    'api:securitySolution-showEndpointExceptions',
    'api:securitySolution-threat-intelligence',
    'api:securitySolution-writeGlobalArtifacts',
    'api:timeline_read',
    'api:timeline_write',
    'api:users-read',
    'app:cloudDefend',
    'app:csp',
    'app:kibana',
    'app:securitySolution',
  ],
  read: [
    'api:alerts-read',
    'api:alerts-signal-update-deprecated-privilege',
    'api:bulkGetUserProfiles',
    'api:cloud-security-posture-read',
    'api:exceptions-read',
    'api:initialize-security-solution',
    'api:lists-read',
    'api:lists-summary',
    'api:notes_read',
    'api:rac',
    'api:rules-read',
    'api:securitySolution',
    'api:securitySolution-entity-analytics',
    'api:securitySolution-showEndpointExceptions',
    'api:securitySolution-threat-intelligence',
    'api:timeline_read',
    'api:users-read',
    'app:cloudDefend',
    'app:csp',
    'app:kibana',
    'app:securitySolution',
  ],
  minimal_all: [
    'api:alerts-all',
    'api:alerts-read',
    'api:bulkGetUserProfiles',
    'api:cloud-security-posture-all',
    'api:cloud-security-posture-read',
    'api:exceptions-all',
    'api:exceptions-read',
    'api:initialize-security-solution',
    'api:lists-all',
    'api:lists-read',
    'api:lists-summary',
    'api:notes_read',
    'api:notes_write',
    'api:rac',
    'api:rules-all',
    'api:rules-read',
    'api:securitySolution',
    'api:securitySolution-crudEndpointExceptions',
    'api:securitySolution-entity-analytics',
    'api:securitySolution-entity-analytics-manage',
    'api:securitySolution-showEndpointExceptions',
    'api:securitySolution-threat-intelligence',
    'api:securitySolution-writeGlobalArtifacts',
    'api:timeline_read',
    'api:timeline_write',
    'api:users-read',
    'app:cloudDefend',
    'app:csp',
    'app:kibana',
    'app:securitySolution',
  ],
  minimal_read: [
    'api:alerts-read',
    'api:alerts-signal-update-deprecated-privilege',
    'api:bulkGetUserProfiles',
    'api:cloud-security-posture-read',
    'api:exceptions-read',
    'api:initialize-security-solution',
    'api:lists-read',
    'api:lists-summary',
    'api:notes_read',
    'api:rac',
    'api:rules-read',
    'api:securitySolution',
    'api:securitySolution-entity-analytics',
    'api:securitySolution-showEndpointExceptions',
    'api:securitySolution-threat-intelligence',
    'api:timeline_read',
    'api:users-read',
    'app:cloudDefend',
    'app:csp',
    'app:kibana',
    'app:securitySolution',
  ],
  endpoint_list_all: [
    'api:securitySolution-readEndpointList',
    'api:securitySolution-writeEndpointList',
  ],
  endpoint_list_read: ['api:securitySolution-readEndpointList'],
  trusted_applications_all: [
    'api:exceptions-all',
    'api:exceptions-read',
    'api:lists-all',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-readTrustedApplications',
    'api:securitySolution-writeGlobalArtifacts',
    'api:securitySolution-writeTrustedApplications',
  ],
  trusted_applications_read: [
    'api:exceptions-read',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-readTrustedApplications',
  ],
  host_isolation_exceptions_all: [
    'api:exceptions-all',
    'api:exceptions-read',
    'api:lists-all',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-accessHostIsolationExceptions',
    'api:securitySolution-deleteHostIsolationExceptions',
    'api:securitySolution-readHostIsolationExceptions',
    'api:securitySolution-writeGlobalArtifacts',
    'api:securitySolution-writeHostIsolationExceptions',
  ],
  host_isolation_exceptions_read: [
    'api:exceptions-read',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-accessHostIsolationExceptions',
    'api:securitySolution-readHostIsolationExceptions',
  ],
  blocklist_all: [
    'api:exceptions-all',
    'api:exceptions-read',
    'api:lists-all',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-readBlocklist',
    'api:securitySolution-writeBlocklist',
    'api:securitySolution-writeGlobalArtifacts',
  ],
  blocklist_read: [
    'api:exceptions-read',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-readBlocklist',
  ],
  event_filters_all: [
    'api:exceptions-all',
    'api:exceptions-read',
    'api:lists-all',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-readEventFilters',
    'api:securitySolution-writeEventFilters',
    'api:securitySolution-writeGlobalArtifacts',
  ],
  event_filters_read: [
    'api:exceptions-read',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-readEventFilters',
  ],
  endpoint_exceptions_all: [
    'api:exceptions-all',
    'api:exceptions-read',
    'api:lists-all',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-crudEndpointExceptions',
    'api:securitySolution-showEndpointExceptions',
    'api:securitySolution-writeGlobalArtifacts',
  ],
  endpoint_exceptions_read: [
    'api:exceptions-read',
    'api:lists-read',
    'api:lists-summary',
    'api:securitySolution-showEndpointExceptions',
  ],
  policy_management_all: [
    'api:securitySolution-readPolicyManagement',
    'api:securitySolution-writePolicyManagement',
  ],
  policy_management_read: ['api:securitySolution-readPolicyManagement'],
  actions_log_management_all: [
    'api:securitySolution-readActionsLogManagement',
    'api:securitySolution-writeActionsLogManagement',
  ],
  actions_log_management_read: ['api:securitySolution-readActionsLogManagement'],
  soc_management_all: ['api:securitySolution-socManagement'],
  host_isolation_all: [
    'api:securitySolution-writeHostIsolation',
    'api:securitySolution-writeHostIsolationRelease',
  ],
  process_operations_all: ['api:securitySolution-writeProcessOperations'],
  file_operations_all: ['api:securitySolution-writeFileOperations'],
  execute_operations_all: ['api:securitySolution-writeExecuteOperations'],
  scan_operations_all: ['api:securitySolution-writeScanOperations'],
};

/**
 * What the `siem` v1 roles of the endpoint list RBAC Cypress specs (`hosts_exist` and
 * `policies_exist`) need to load the Endpoints page and fetch the Fleet package and agent policies:
 * app and API access, the endpoint list routes, and the policy management actions Fleet checks
 * through `ENDPOINT_PRIVILEGES` (`fleet/common/constants/authz.ts`). Already covered by the exact
 * pin above; asserted on their own so that whoever edits the pin sees these drop by name.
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

const fetchAppApiActions = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>
): Promise<Record<string, string[]>> => {
  const response = await apiClient.get('api/security/privileges?includeActions=true', {
    headers: { ...headers, 'kbn-xsrf': 'true', ...PUBLIC_API_HEADERS },
    responseType: 'json',
  });

  expect(response).toHaveStatusCode(200);

  const privileges = (response.body as { features: Record<string, Record<string, string[]>> })
    .features[SECURITY_FEATURE_ID_V1];
  expect(privileges).toBeDefined();

  return sortedAppApiActions(privileges);
};

apiTest.describe(
  `deprecated ${SECURITY_FEATURE_ID_V1} app: and api: actions`,
  { tag: [...tags.stateful.classic] },
  () => {
    apiTest(
      `pins the app: and api: actions of every ${SECURITY_FEATURE_ID_V1} privilege`,
      async ({ apiClient, requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKey('admin');
        const actual = await fetchAppApiActions(apiClient, apiKeyHeader);

        // Guards against a vacuous pass: the feature must still register privileges, and none of
        // them may lose every app: and api: action, which the exact comparison would only report
        // as a diff to an empty list.
        expect(Object.keys(actual).length).toBeGreaterThan(0);
        expect(
          Object.entries(actual)
            .filter(([, actions]) => actions.length === 0)
            .map(([privilegeId]) => privilegeId)
        ).toStrictEqual([]);

        expect(actual).toStrictEqual(sortedValues(EXPECTED_APP_API_ACTIONS));
      }
    );

    apiTest(
      `keeps the actions the endpoint list relies on in ${SECURITY_FEATURE_ID_V1}`,
      async ({ apiClient, requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKey('admin');
        const actual = await fetchAppApiActions(apiClient, apiKeyHeader);

        const missing = Object.entries(ENDPOINT_LIST_REQUIRED_ACTIONS).flatMap(
          ([privilegeId, required]) =>
            required
              .filter((action) => !(actual[privilegeId] ?? []).includes(action))
              .map(
                (action) => `${SECURITY_FEATURE_ID_V1}.${privilegeId} no longer grants ${action}`
              )
        );

        expect(missing).toStrictEqual([]);
      }
    );
  }
);
