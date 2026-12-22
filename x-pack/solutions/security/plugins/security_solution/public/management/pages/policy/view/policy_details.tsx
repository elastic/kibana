/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useLocation } from 'react-router-dom';
import { EuiCallOut, EuiLoadingSpinner, EuiPageTemplate } from '@elastic/eui';
import type {
  AppHeaderBack,
  AppHeaderStatusSummary,
  AppHeaderStatusSummaryItem,
} from '@kbn/app-header';
import type { GetAgentStatusResponse } from '@kbn/fleet-plugin/common';
import type {
  MaybeImmutable,
  PolicyData,
  PolicyDetailsRouteState,
} from '../../../../../common/endpoint/types';
import { usePolicyDetailsSelector } from './policy_hooks';
import { policyDetails, apiError } from '../store/policy_details/selectors';
import { useFetchAgentByAgentPolicySummary } from '../../../hooks/policy/use_fetch_endpoint_policy_agent_summary';
import { usePolicyTabs } from './tabs';
import { AdministrationListPage } from '../../../components/administration_list_page';
import { getPoliciesPath } from '../../../common/routing';
import { useKibana } from '../../../../common/lib/kibana';
import { APP_UI_ID } from '../../../../../common/constants';
import type { AppHeaderBackLink } from '../../../hooks/use_app_header_back';
import { useAppHeaderBack } from '../../../hooks/use_app_header_back';

const POLICIES_LIST_LABEL = i18n.translate(
  'xpack.securitySolution.policyDetails.policiesBackLabel',
  { defaultMessage: 'Policies' }
);

const POLICY_DETAILS_ERROR_TITLE = i18n.translate(
  'xpack.securitySolution.policyDetails.errorPageTitle',
  { defaultMessage: 'Policy details' }
);

const AGENT_STATUS_TITLE = i18n.translate(
  'xpack.securitySolution.endpoint.policyDetails.agentsSummary.title',
  { defaultMessage: 'Agent status' }
);

type AgentStatusSummary = GetAgentStatusResponse['results'];

/**
 * Agent statuses in header order: the first 3 render inline, all of them render in the Total
 * popover. Together they add up to Fleet's `active` count.
 */
const AGENT_STATUSES: ReadonlyArray<
  Omit<AppHeaderStatusSummaryItem, 'count'> & { field: keyof AgentStatusSummary }
> = [
  {
    field: 'online',
    color: 'success',
    label: i18n.translate('xpack.securitySolution.endpoint.policyDetails.agentsSummary.healthy', {
      defaultMessage: 'Healthy',
    }),
    'data-test-subj': 'policyAgentsSummary-healthy',
  },
  {
    field: 'error',
    color: 'warning',
    label: i18n.translate('xpack.securitySolution.endpoint.policyDetails.agentsSummary.unhealthy', {
      defaultMessage: 'Unhealthy',
    }),
    'data-test-subj': 'policyAgentsSummary-unhealthy',
  },
  {
    field: 'uninstalled',
    color: 'danger',
    label: i18n.translate(
      'xpack.securitySolution.endpoint.policyDetails.agentsSummary.uninstalled',
      { defaultMessage: 'Uninstalled' }
    ),
    'data-test-subj': 'policyAgentsSummary-uninstalled',
  },
  {
    field: 'offline',
    color: 'unknown',
    label: i18n.translate('xpack.securitySolution.endpoint.policyDetails.agentsSummary.offline', {
      defaultMessage: 'Offline',
    }),
    'data-test-subj': 'policyAgentsSummary-offline',
  },
  {
    field: 'updating',
    color: 'neutral',
    label: i18n.translate('xpack.securitySolution.endpoint.policyDetails.agentsSummary.updating', {
      defaultMessage: 'Updating',
    }),
    'data-test-subj': 'policyAgentsSummary-updating',
  },
  {
    field: 'orphaned',
    color: 'risk',
    label: i18n.translate('xpack.securitySolution.endpoint.policyDetails.agentsSummary.orphaned', {
      defaultMessage: 'Orphaned',
    }),
    'data-test-subj': 'policyAgentsSummary-orphaned',
  },
];

/**
 * Renders once `policyItem` has loaded. Owns the fully-populated header (title, tabs, agent status
 * summary, docLink) and the tab content body.
 */
const PolicyDetailsLoaded = React.memo<{
  policyItem: MaybeImmutable<PolicyData>;
  back: AppHeaderBack | undefined;
  docLink: string;
}>(({ policyItem, back, docLink }) => {
  // `keepPreviousData: false` so another policy's counts are never shown while this one loads.
  const { data: agentSummary } = useFetchAgentByAgentPolicySummary(policyItem.policy_ids, {
    keepPreviousData: false,
  });
  const { tabs, body } = usePolicyTabs();

  // Rendered only once the counts are loaded, so a pending or failed request never shows as zeros.
  const statusSummary = useMemo<AppHeaderStatusSummary | undefined>(
    () =>
      agentSummary && {
        total: agentSummary.active,
        popoverTitle: AGENT_STATUS_TITLE,
        statuses: AGENT_STATUSES.map(({ field, ...status }) => ({
          ...status,
          count: agentSummary[field] ?? 0,
        })),
      },
    [agentSummary]
  );

  return (
    <AdministrationListPage
      data-test-subj="policyDetailsPage"
      title={policyItem.name}
      back={back}
      tabs={tabs}
      statusSummary={statusSummary}
      docLink={docLink}
      restrictWidth={true}
    >
      {body}
    </AdministrationListPage>
  );
});

PolicyDetailsLoaded.displayName = 'PolicyDetailsLoaded';

export const PolicyDetails = React.memo(() => {
  const { state: routeState = {} } = useLocation<PolicyDetailsRouteState>();
  const {
    services: { docLinks },
  } = useKibana();

  const policyApiError = usePolicyDetailsSelector(apiError);
  const policyItem = usePolicyDetailsSelector(policyDetails);

  // The IA parent (`Policies`) unless the route state carries an explicit satellite origin (e.g.
  // opened from the Endpoints list or from Fleet). Tab switches keep that state.
  const policiesBackLink = useMemo<AppHeaderBackLink>(
    () => ({
      label: POLICIES_LIST_LABEL,
      navigateTo: [APP_UI_ID, { path: getPoliciesPath() }],
    }),
    []
  );
  const back = useAppHeaderBack(routeState?.backLink ?? policiesBackLink);

  if (policyApiError || !policyItem) {
    return (
      <AdministrationListPage
        data-test-subj="policyDetailsPage"
        title={POLICY_DETAILS_ERROR_TITLE}
        back={back}
        docLink={docLinks.links.securitySolution.policies}
        isHeaderLoading={!policyApiError}
        restrictWidth={true}
      >
        <EuiPageTemplate.Section grow={false} alignment="center">
          {policyApiError ? (
            <EuiCallOut announceOnMount={false} color="danger" title={policyApiError?.error}>
              <span data-test-subj="policyDetailsIdNotFoundMessage">{policyApiError?.message}</span>
            </EuiCallOut>
          ) : (
            <EuiLoadingSpinner
              className="essentialAnimation"
              size="xl"
              data-test-subj="policyDetailsLoading"
            />
          )}
        </EuiPageTemplate.Section>
      </AdministrationListPage>
    );
  }

  return (
    <PolicyDetailsLoaded
      policyItem={policyItem}
      back={back}
      docLink={docLinks.links.securitySolution.policies}
    />
  );
});

PolicyDetails.displayName = 'PolicyDetails';
