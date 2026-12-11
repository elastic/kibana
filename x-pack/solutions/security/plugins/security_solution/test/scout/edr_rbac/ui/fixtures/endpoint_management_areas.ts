/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecurityPageName } from '@kbn/deeplinks-security';
import {
  BLOCKLIST_PATH,
  ENDPOINTS_PATH,
  ENDPOINT_EXCEPTIONS_PATH,
  EVENT_FILTERS_PATH,
  HOST_ISOLATION_EXCEPTIONS_PATH,
  POLICIES_PATH,
  RESPONSE_ACTIONS_HISTORY_PATH,
  TRUSTED_APPS_PATH,
  TRUSTED_DEVICES_PATH,
} from '../../../../../common/constants';

export interface EndpointManagementArea {
  /**
   * Deep link id. Both surfaces key off it: the nav item is `nav-item-id-<id>` on serverless and
   * `solutionSideNavPanelLink-<id>` on stateful, and the Manage landing card is `LandingItem-<id>`.
   */
  readonly linkId: string;
  /** Sub-feature privilege prefix that grants the area, e.g. `blocklist_` for `blocklist_read`. */
  readonly privilegePrefix: string;
  /** Route of the area's page inside the Security app, e.g. `/administration/blocklist`. */
  readonly pagePath: string;
  /** Test subject the page renders when the role may open it; a denied role gets `noPrivilegesPage`. */
  readonly readyTestSubj: string;
  /** Test subject prefix of an artifact list page, e.g. `blocklistPage`. Absent for non-artifact areas. */
  readonly artifactTestSubjPrefix?: string;
}

/**
 * Every artifact type shares one nav item and one landing card, so several privilege prefixes map
 * onto `artifacts`. Each prefix is still exercised separately: the privilege differs even where the
 * surface does not.
 */
export const ENDPOINT_MANAGEMENT_AREAS: readonly EndpointManagementArea[] = [
  {
    linkId: SecurityPageName.endpoints,
    privilegePrefix: 'endpoint_list_',
    pagePath: ENDPOINTS_PATH,
    readyTestSubj: 'endpointPage',
  },
  {
    linkId: SecurityPageName.policies,
    privilegePrefix: 'policy_management_',
    pagePath: POLICIES_PATH,
    readyTestSubj: 'policyListPage',
  },
  {
    linkId: SecurityPageName.artifacts,
    privilegePrefix: 'trusted_applications_',
    pagePath: TRUSTED_APPS_PATH,
    readyTestSubj: 'trustedAppsListPage-container',
    artifactTestSubjPrefix: 'trustedAppsListPage',
  },
  {
    linkId: SecurityPageName.artifacts,
    privilegePrefix: 'trusted_devices_',
    pagePath: TRUSTED_DEVICES_PATH,
    readyTestSubj: 'trustedDevicesList-container',
    artifactTestSubjPrefix: 'trustedDevicesList',
  },
  {
    linkId: SecurityPageName.artifacts,
    privilegePrefix: 'event_filters_',
    pagePath: EVENT_FILTERS_PATH,
    readyTestSubj: 'EventFiltersListPage-container',
    artifactTestSubjPrefix: 'EventFiltersListPage',
  },
  {
    linkId: SecurityPageName.artifacts,
    privilegePrefix: 'blocklist_',
    pagePath: BLOCKLIST_PATH,
    readyTestSubj: 'blocklistPage-container',
    artifactTestSubjPrefix: 'blocklistPage',
  },
  {
    linkId: SecurityPageName.artifacts,
    privilegePrefix: 'host_isolation_exceptions_',
    pagePath: HOST_ISOLATION_EXCEPTIONS_PATH,
    readyTestSubj: 'hostIsolationExceptionsListPage-container',
    artifactTestSubjPrefix: 'hostIsolationExceptionsListPage',
  },
  {
    linkId: SecurityPageName.artifacts,
    privilegePrefix: 'endpoint_exceptions_',
    pagePath: ENDPOINT_EXCEPTIONS_PATH,
    readyTestSubj: 'endpointExceptionsListPage-container',
    artifactTestSubjPrefix: 'endpointExceptionsListPage',
  },
  {
    linkId: SecurityPageName.responseActionsHistory,
    privilegePrefix: 'actions_log_management_',
    pagePath: RESPONSE_ACTIONS_HISTORY_PATH,
    readyTestSubj: 'responseActionsPage',
  },
];

export const ENDPOINT_MANAGEMENT_LINK_IDS: readonly string[] = [
  ...new Set(ENDPOINT_MANAGEMENT_AREAS.map(({ linkId }) => linkId)),
];

/** Resolves privilege prefixes to their areas, throwing on an unknown prefix so a rename fails at load time. */
export const getEndpointManagementAreas = (
  privilegePrefixes: readonly string[]
): EndpointManagementArea[] =>
  privilegePrefixes.map((prefix) => {
    const area = ENDPOINT_MANAGEMENT_AREAS.find(
      ({ privilegePrefix }) => privilegePrefix === prefix
    );
    if (!area) {
      throw new Error(`No Endpoint management area has the privilege prefix ${prefix}`);
    }
    return area;
  });
