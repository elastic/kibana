/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { IS_AGENTLESS_QUERY_PARAM } from '../../common/constants';
import { splitPkgKey } from '../../common/services';
import type { DynamicPage, DynamicPagePathValues, StaticPage } from '../constants';

/**
 * The page the add, edit, upgrade and copy integration policy pages return to on Cancel and
 * after saving. It also picks the app (Fleet or Integrations) the page opens in, and its
 * breadcrumbs.
 */
export type PackagePolicyReturnTarget =
  /** Fleet: the agent policy details page */
  | 'agent-policy'
  /** Integrations: the integration's Overview tab */
  | 'integration-overview'
  /** Integrations: the integration's Integration policies tab */
  | 'integration-policies'
  /** Integrations: the Installed integrations tab */
  | 'installed-integrations';

export const RETURN_TARGET_QUERY_PARAM = 'from';

// The query param values predate the return targets and are kept so existing links keep working.
const QUERY_PARAM_VALUES: Partial<Record<PackagePolicyReturnTarget, string>> = {
  'agent-policy': 'fleet-policy-list',
  'integration-policies': 'integrations-policy-list',
  'installed-integrations': 'installed-integrations',
};

type GetHref = (page: StaticPage | DynamicPage, values?: DynamicPagePathValues) => string;

/** Reads the return target from a page's query string, or `defaultTarget` when there is none. */
export const parseReturnTarget = (
  search: string,
  defaultTarget: PackagePolicyReturnTarget
): PackagePolicyReturnTarget => {
  const value = new URLSearchParams(search).get(RETURN_TARGET_QUERY_PARAM);
  const match = (
    Object.entries(QUERY_PARAM_VALUES) as Array<[PackagePolicyReturnTarget, string]>
  ).find(([, queryValue]) => queryValue === value);
  return match ? match[0] : defaultTarget;
};

/** The query string (without `?`) that carries a return target. */
export const getReturnTargetQuery = (returnTarget: PackagePolicyReturnTarget): string => {
  const value = QUERY_PARAM_VALUES[returnTarget];
  return value ? new URLSearchParams({ [RETURN_TARGET_QUERY_PARAM]: value }).toString() : '';
};

/**
 * The link to the edit or copy page of an integration policy. The page opens in the app of its
 * return target. Policies without an agent policy (orphaned or agentless) always open in
 * Integrations, since the Fleet routes need an agent policy, and return to the integration.
 */
export const getPackagePolicyFormHref = ({
  getHref,
  action,
  packagePolicyId,
  agentPolicyId,
  returnTarget,
  isAgentless = false,
  useIntegrationsRoute = false,
}: {
  getHref: GetHref;
  action: 'edit' | 'copy';
  packagePolicyId: string;
  agentPolicyId?: string;
  returnTarget: PackagePolicyReturnTarget;
  /** Adds the hint that makes the page read and write through the agentless API. */
  isAgentless?: boolean;
  /** Opens the page in Integrations, whatever the return target. */
  useIntegrationsRoute?: boolean;
}): string => {
  const inIntegrations = useIntegrationsRoute || !agentPolicyId || returnTarget !== 'agent-policy';

  const path = inIntegrations
    ? getHref(action === 'edit' ? 'integration_policy_edit' : 'integration_policy_copy', {
        packagePolicyId,
      })
    : getHref(action === 'edit' ? 'edit_integration' : 'copy_integration', {
        policyId: agentPolicyId,
        packagePolicyId,
      });

  // Each route already defaults to its own app's page, so the param is only needed otherwise. The
  // Integrations route has no agent policy to return to, so it returns to the integration instead.
  const routeDefault: PackagePolicyReturnTarget = inIntegrations
    ? 'integration-policies'
    : 'agent-policy';
  const omitParam =
    returnTarget === routeDefault || (inIntegrations && returnTarget === 'agent-policy');
  const params = new URLSearchParams(omitParam ? '' : getReturnTargetQuery(returnTarget));
  if (isAgentless) {
    params.set(IS_AGENTLESS_QUERY_PARAM, 'true');
  }
  const query = params.toString();

  return query ? `${path}?${query}` : path;
};

/** The link to the page a return target points to. */
export const getReturnTargetHref = ({
  getHref,
  returnTarget,
  pkgkey,
  agentPolicyId,
}: {
  getHref: GetHref;
  returnTarget: PackagePolicyReturnTarget;
  pkgkey?: string;
  agentPolicyId?: string;
}): string => {
  switch (returnTarget) {
    case 'installed-integrations': {
      const href = getHref('integrations_installed', {});
      // Reopens the policies flyout of the integration the user came from.
      return pkgkey ? `${href}?viewPolicies=${splitPkgKey(pkgkey).pkgName}` : href;
    }
    case 'integration-policies':
      return pkgkey
        ? getHref('integration_details_policies', { pkgkey })
        : getHref('integrations_installed', {});
    case 'integration-overview':
      return pkgkey
        ? getHref('integration_details_overview', { pkgkey })
        : getHref('integrations_all', {});
    case 'agent-policy':
      if (agentPolicyId) {
        return getHref('policy_details', { policyId: agentPolicyId });
      }
      return pkgkey
        ? getHref('integration_details_overview', { pkgkey })
        : getHref('agent_list', {});
  }
};
