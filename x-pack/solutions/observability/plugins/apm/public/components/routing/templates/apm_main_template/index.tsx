/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import type { EuiPageSectionProps } from '@elastic/eui';
import { EuiPageSection, EuiSpacer } from '@elastic/eui';
import type { AppHeaderProps } from '@kbn/app-header';
import { AppHeader } from '@kbn/app-header';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ObservabilityPageTemplateProps } from '@kbn/observability-shared-plugin/public';
import type { KibanaPageTemplateProps } from '@kbn/shared-ux-page-kibana-template';
import { NoDataPage } from '@kbn/shared-ux-page-no-data';
import { useLocation } from 'react-router-dom';
import type { ObservabilityOnboardingLocatorParams } from '@kbn/deeplinks-observability';
import { OBSERVABILITY_ONBOARDING_LOCATOR } from '@kbn/deeplinks-observability';
import { useDefaultAiAssistantStarterPromptsForAPM } from '../../../../hooks/use_default_ai_assistant_starter_prompts_for_apm';
import { useFetcher } from '../../../../hooks/use_fetcher';
import type { ApmPluginStartDeps } from '../../../../plugin';
import { useApmAppMenuConfig } from '../../app_root/apm_app_menu/apm_app_menu_context';
import { getNoDataAppMenuConfig } from './get_no_data_app_menu_config';
import { mergeAppMenuConfigs } from './merge_app_menu_configs';
import { useHasApmData } from './use_has_apm_data';
import { getNoDataConfig } from '../no_data_config';

// Paths that must skip the no data screen
const bypassNoDataScreenPaths = ['/settings', '/diagnostics'];

// Guarantee's responsiveness of the header content
const headerContentStyles = css`
  contain: inline-size;
`;

// Lets the no data card fill the page and stay centered below AppHeader. The height is explicit
// because the APM theme provider wrapper is not a flex container, so the page can't grow to fit.
const noDataSectionContentStyles = css`
  display: flex;
  flex-direction: column;
  min-height: var(--kbn-application--content-height, 100vh);
`;

// Keeps the page content mounted, so its requests don't have to wait for the APM data check
const hiddenContentStyles = css`
  visibility: hidden;
`;

/**
 * AppHeader contract for ApmMainTemplate (kibana-team#3549 / #282981).
 * Search bars stay outside AppHeader via the template `searchBar` prop.
 */
export type ApmMainTemplateHeaderProps = AppHeaderProps;

export type ApmMainTemplateProps = {
  children: React.ReactNode;
  searchBar?: React.ReactNode;
  header: ApmMainTemplateHeaderProps;
} & Omit<KibanaPageTemplateProps, 'children' | 'noDataConfig' | 'pageHeader'> &
  Pick<ObservabilityPageTemplateProps, 'pageSectionProps'>;

/*
 * This template contains:
 *  - The Shared Observability Nav
 *  - Page header via AppHeader (`header`)
 *  - Optional search bar below the header
 *  - The no data screen, in place of the search bar and children, when there is no APM data
 */
export function ApmMainTemplate({
  header,
  children,
  searchBar,
  pageSectionProps,
  ...pageTemplateProps
}: ApmMainTemplateProps) {
  const location = useLocation();
  const registeredAppMenu = useApmAppMenuConfig();

  const { services } = useKibana<ApmPluginStartDeps>();
  const { docLinks, observabilityShared, application, share } = services;
  const onboardingLocator = share?.url.locators.get<ObservabilityOnboardingLocatorParams>(
    OBSERVABILITY_ONBOARDING_LOCATOR
  );
  const addDataUrl = onboardingLocator?.useUrl({ category: 'application' }) ?? '';
  const ObservabilityPageTemplate = observabilityShared.navigation.PageTemplate;

  const { hasApmData, isCheckingApmData } = useHasApmData();

  // create static data view on initial load
  useFetcher(
    (callApmApi) => {
      const canCreateDataView = application?.capabilities.savedObjectsManagement.edit;

      if (canCreateDataView) {
        return callApmApi('POST /internal/apm/data_view/static');
      }
    },
    [application?.capabilities.savedObjectsManagement.edit],
    { useLegacyCallApmApi: true }
  );

  const shouldBypassNoDataScreen = bypassNoDataScreenPaths.some((path) =>
    location.pathname.includes(path)
  );

  const { data: fleetApmPoliciesData } = useFetcher(
    (callApmApi) => {
      if (!isCheckingApmData && !hasApmData && !shouldBypassNoDataScreen) {
        return callApmApi('GET /internal/apm/fleet/has_apm_policies');
      }
    },
    [shouldBypassNoDataScreen, hasApmData, isCheckingApmData]
  );

  const noDataConfig = getNoDataConfig({
    docsLink: docLinks!.links.observability.guide,
    hasApmData,
    shouldBypassNoDataScreen,
    loading: isCheckingApmData,
    addDataUrl,
  });

  useDefaultAiAssistantStarterPromptsForAPM({
    hasApmData: !!hasApmData,
    hasApmIntegrations: fleetApmPoliciesData?.hasApmPolicies,
    noDataConfig,
  });

  // Without APM data, the global menu only has Settings and Add data.
  // Don't also call chrome.setAppMenu: the classic header would show the same actions twice.
  const globalMenu = hasApmData ? registeredAppMenu : getNoDataAppMenuConfig(registeredAppMenu);
  const showPageContent = hasApmData || shouldBypassNoDataScreen;
  const resolvedHeader: ApmMainTemplateHeaderProps = showPageContent
    ? { ...header, menu: mergeAppMenuConfigs(globalMenu, header.menu) }
    : { title: header.title, back: header.back, menu: globalMenu };

  // `noDataConfig` is not passed to the page template because it would replace all the
  // children, including AppHeader. The no data card is rendered as the page body instead.
  return (
    <ObservabilityPageTemplate
      isPageDataLoaded={!isCheckingApmData}
      {...pageTemplateProps}
      pageSectionProps={
        noDataConfig
          ? { paddingSize: 'none', contentProps: { css: noDataSectionContentStyles } }
          : { ...pageSectionProps, paddingSize: 'none' }
      }
    >
      <AppHeader spacing="standard" {...resolvedHeader} />
      {noDataConfig ? (
        <NoDataPage {...noDataConfig} />
      ) : (
        <EuiPageSection
          paddingSize="m"
          restrictWidth={false}
          css={showPageContent ? undefined : hiddenContentStyles}
          {...omitPaddingSize(pageSectionProps)}
        >
          {searchBar && (
            <div css={headerContentStyles}>
              {searchBar}
              <EuiSpacer size="s" />
            </div>
          )}
          {children}
        </EuiPageSection>
      )}
    </ObservabilityPageTemplate>
  );
}

function omitPaddingSize(
  props: EuiPageSectionProps | undefined
): Omit<EuiPageSectionProps, 'paddingSize'> | undefined {
  if (!props) {
    return undefined;
  }
  const { paddingSize: _paddingSize, ...rest } = props;
  return rest;
}
