/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EuiFlexGroup, EuiLoadingSpinner, EuiPageTemplate, useEuiTheme } from '@elastic/eui';
import { Route, Routes } from '@kbn/shared-ux-router';
import { dynamic } from '@kbn/shared-ux-utility';
import { Redirect, useHistory, useLocation, useParams } from 'react-router-dom';
import { useBreadcrumbs } from '@kbn/observability-shared-plugin/public';
import { i18n } from '@kbn/i18n';
import { useExecutionContext } from '@kbn/kibana-react-plugin/public';
import { NIGHTSHIFT_APP_ID, OBSERVABILITY_OVERVIEW_APP_ID } from '@kbn/deeplinks-observability';
import {
  getNightshiftCapabilities,
  NIGHTSHIFT_ENABLED_FLAG,
  SETTINGS_TAB_IDS,
} from '@kbn/nightshift-shared';
import { NIGHTSHIFT_APP_ROUTE } from '../../common/constants';
import { useAgentActivity } from '../pages/knowledge/wiki/use_agent_activity';
import { getNightshiftPageBackground } from '../common/page_background';
import {
  DETECTION_PAGE_TITLE,
  INVESTIGATIONS_PAGE_TITLE,
  KNOWLEDGE_PAGE_TITLE,
  NightshiftAppHeader,
  SERVICES_PAGE_TITLE,
  SETTINGS_PAGE_TITLE,
  SOURCES_PAGE_TITLE,
  TEAMS_PAGE_TITLE,
} from '../components/app_header';
import { useIntroBannerDismissal } from '../components/use_intro_banner_dismissal';
import { useSignificantEventsAvailability } from '../data/availability/use_significant_events_availability';
import { useScanFinishedToasts } from '../data/source_scan/scan_toast';
import {
  isNightshiftSetUp,
  useInvestigatorServiceAccount,
} from '../data/service_accounts/use_investigator_service_account';
import { useDeveloperMode } from '../hooks/use_developer_mode';
import { useIsMobile, usePageSectionPaddingSize } from '../hooks/use_is_mobile';
import { useKibana } from '../hooks/use_kibana';
import {
  DETECTION_TAB_IDS,
  isDetectionTabId,
  isDeveloperModeTab,
} from '../pages/detection/detection_tabs';
import { useSuggestAutomationsAction } from '../pages/automations/hooks/use_suggest_automations_action';
import { KNOWLEDGE_TAB_IDS } from '../pages/knowledge/knowledge_tabs';
import { useOnboardingVisibility } from '../pages/landing/onboarding/use_onboarding_visibility';

/** Onboarding has a second column for the "Get started" card. */
const ONBOARDING_MAX_WIDTH = '1040px';

// Module-lifetime state survives app remounts but resets on browser reload.
const onboardingFinishedSpacesThisLoad = new Set<string>();

/** Fixed page names, so ids and query strings never reach execution context. */
const getExecutionContextPage = (pathname: string, canUseAutomationsPage: boolean): string => {
  const [, section, tab] = pathname.split('/');
  const withTab = (tabs: readonly string[]) =>
    tab && tabs.includes(tab) ? `${section}/${tab}` : section;

  switch (section) {
    case 'detections':
      return withTab(DETECTION_TAB_IDS);
    case 'knowledge':
      return withTab(KNOWLEDGE_TAB_IDS);
    case 'settings':
      return withTab(SETTINGS_TAB_IDS);
    case 'sources':
      return 'sources';
    case 'teams':
      return tab ? 'teams/team' : 'teams';
    case 'services':
      return 'services';
    case 'investigations':
      return 'investigations';
    case 'automations':
      return canUseAutomationsPage ? 'automations' : 'landing';
    default:
      return 'landing';
  }
};

const getCenteredLoadingFallback = (testSubject: string) => (
  <EuiFlexGroup justifyContent="center" data-test-subj={testSubject}>
    <EuiLoadingSpinner size="xl" />
  </EuiFlexGroup>
);

const getPageSectionLoadingFallback = (testSubject: string) => (
  <EuiPageTemplate.Section component="div" color="transparent" restrictWidth={false}>
    <EuiLoadingSpinner size="xl" data-test-subj={testSubject} />
  </EuiPageTemplate.Section>
);

const NightshiftApp = dynamic(
  () =>
    import('../pages/landing/app').then(({ NightshiftApp: Page }) => ({
      default: Page,
    })),
  { fallback: getCenteredLoadingFallback('nightshiftPageLazyLoading') }
);

const InvestigationsPage = dynamic(
  () =>
    import('../pages/investigations/investigations_page').then(({ InvestigationsPage: Page }) => ({
      default: Page,
    })),
  { fallback: getCenteredLoadingFallback('nightshiftPageLazyLoading') }
);

const AutomationsPage = dynamic(
  () =>
    import('../pages/automations/automations_page').then(({ AutomationsPage: Page }) => ({
      default: Page,
    })),
  { fallback: getCenteredLoadingFallback('nightshiftPageLazyLoading') }
);

const CustomContextFlyout = dynamic(() =>
  import('../components/global_flyouts/custom_context/custom_context_flyout').then(
    ({ CustomContextFlyout: Flyout }) => ({ default: Flyout })
  )
);

const StartInvestigationPanel = dynamic(() =>
  import('../components/start_investigation_panel').then(({ StartInvestigationPanel: Panel }) => ({
    default: Panel,
  }))
);

const loadNightshiftOnboarding = () =>
  import('../pages/landing/onboarding/onboarding').then(({ NightshiftOnboarding: Page }) => ({
    default: Page,
  }));

const NightshiftOnboarding = dynamic(loadNightshiftOnboarding, {
  fallback: getCenteredLoadingFallback('nightshiftPageLazyLoading'),
});

const SetupNightshiftOnboarding = dynamic(loadNightshiftOnboarding, {
  fallback: getCenteredLoadingFallback('nightshiftOnboardingLazyLoading'),
});

const SettingsPage = dynamic(
  () =>
    import('../pages/settings/page').then(({ SettingsPage: Page }) => ({
      default: Page,
    })),
  {
    fallback: getPageSectionLoadingFallback('nightshiftSettingsPageLazyLoading'),
  }
);

const KnowledgePage = dynamic(
  () =>
    import('../pages/knowledge/page').then(({ KnowledgePage: Page }) => ({
      default: Page,
    })),
  {
    fallback: getPageSectionLoadingFallback('nightshiftKnowledgePageLazyLoading'),
  }
);

const SourcesPage = dynamic(
  () =>
    import('../pages/sources/page').then(({ SourcesPage: Page }) => ({
      default: Page,
    })),
  {
    fallback: getPageSectionLoadingFallback('nightshiftSourcesPageLazyLoading'),
  }
);

const OwnershipPage = dynamic(
  () =>
    import('../pages/ownership/page').then(({ OwnershipPage: Page }) => ({
      default: Page,
    })),
  {
    fallback: getPageSectionLoadingFallback('nightshiftOwnershipPageLazyLoading'),
  }
);

const DetectionPage = dynamic(
  () =>
    import('../pages/detection/page').then(({ DetectionPage: Page }) => ({
      default: Page,
    })),
  {
    fallback: getPageSectionLoadingFallback('nightshiftDetectionPageLazyLoading'),
  }
);

export const DetectionRoute = ({
  headerProps,
}: {
  headerProps: React.ComponentProps<typeof DetectionPage>['headerProps'];
}) => {
  const { tab } = useParams<{ tab?: string }>();
  const { search } = useLocation();
  const { isDeveloperMode } = useDeveloperMode();

  if (!tab || !isDetectionTabId(tab) || (isDeveloperModeTab(tab) && !isDeveloperMode)) {
    return <Redirect to={{ pathname: '/detections/events', search }} />;
  }

  return <DetectionPage headerProps={headerProps} tab={tab} />;
};

/** Mounts the agent-activity refresh, which needs the query client the app provides. */
const AgentActivityWatcher = (): null => {
  useAgentActivity();
  return null;
};

export function NightshiftPage(): React.ReactElement | null {
  const { euiTheme } = useEuiTheme();
  const isMobile = useIsMobile();
  const sectionPaddingSize = usePageSectionPaddingSize();
  const {
    application,
    executionContext,
    featureFlags,
    http: { basePath },
    serverless,
    observabilityShared,
    nightshiftInvestigations,
    agentBuilder,
  } = useKibana().services;
  const { PageTemplate: ObservabilityPageTemplate } = observabilityShared.navigation;
  const { pathname, search } = useLocation();
  const history = useHistory();
  const spaceBasePath = basePath.get() || 'default';
  const { canShow, canManage, canManageAndConfigure } = getNightshiftCapabilities(
    application.capabilities.nightshift
  );
  const suggestAutomationsAction = useSuggestAutomationsAction(canManage);
  const settingsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/settings',
  });
  const detectionSettingsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/settings/detections?origin=detections',
  });
  const investigationSettingsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/settings/investigations?origin=automations',
  });
  const sourcesHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/sources',
  });
  const nightshiftEnabled = featureFlags.useBooleanValue(NIGHTSHIFT_ENABLED_FLAG, false);
  const canUseAutomations =
    nightshiftEnabled && nightshiftInvestigations?.investigationsClient != null;
  const automationsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/automations',
  });
  const navigateToSettings = useCallback(
    () => application.navigateToUrl(settingsHref),
    [application, settingsHref]
  );
  const navigateToDetectionSettings = useCallback(
    () => application.navigateToUrl(detectionSettingsHref),
    [application, detectionSettingsHref]
  );
  const navigateToInvestigationSettings = useCallback(
    () => application.navigateToUrl(investigationSettingsHref),
    [application, investigationSettingsHref]
  );
  const navigateToAutomations = useCallback(
    () => application.navigateToUrl(automationsHref),
    [application, automationsHref]
  );
  const navigateToSources = useCallback(
    () => application.navigateToUrl(sourcesHref),
    [application, sourcesHref]
  );
  const isKnowledgePage = pathname === '/knowledge' || pathname.startsWith('/knowledge/');
  const isSourcesPage = pathname === '/sources' || pathname.startsWith('/sources/');
  const isDetectionPage = pathname === '/detections' || pathname.startsWith('/detections/');
  const isSettingsPage = pathname === '/settings' || pathname.startsWith('/settings/');
  const isTeamsPage = pathname === '/teams' || pathname.startsWith('/teams/');
  const isServicesPage = pathname === '/services' || pathname.startsWith('/services/');
  const canUseAutomationsPage = canUseAutomations && pathname.startsWith('/automations');
  const isInvestigationsPage =
    pathname === '/investigations' || pathname.startsWith('/investigations/');
  const isAutomationDetailRoute = pathname.startsWith('/automations/');

  // The custom context API is disabled (404) unless the nightshift.enabled flag is on.
  const canViewCustomContext =
    canShow && nightshiftInvestigations?.investigationsClient != null && nightshiftEnabled;
  const [isCustomContextFlyoutOpen, setIsCustomContextFlyoutOpen] = useState(false);
  const openCustomContextFlyout = useCallback(() => setIsCustomContextFlyoutOpen(true), []);
  const closeCustomContextFlyout = useCallback(() => setIsCustomContextFlyoutOpen(false), []);

  const { isAvailable, isLoading: isAvailabilityLoading } = useSignificantEventsAvailability();

  const onboarding = useOnboardingVisibility({
    isEnabled: canManage && nightshiftInvestigations?.investigationsClient != null,
    forceOnboarding: new URLSearchParams(search).get('onboarding') === '1',
  });
  const { dismiss: dismissOnboarding } = onboarding;
  const finishOnboarding = useCallback(() => {
    const params = new URLSearchParams(history.location.search);
    params.delete('onboarding');
    history.replace({ search: params.toString() });
    dismissOnboarding();
  }, [dismissOnboarding, history]);
  const isOnboarding = !canUseAutomationsPage && !isInvestigationsPage && onboarding.showOnboarding;
  const previousIsOnboarding = useRef(isOnboarding);
  const [onboardingFinishedSpace, setOnboardingFinishedSpace] = useState<string | undefined>(() =>
    onboardingFinishedSpacesThisLoad.has(spaceBasePath) ? spaceBasePath : undefined
  );
  useEffect(() => {
    if (previousIsOnboarding.current && !isOnboarding) {
      onboardingFinishedSpacesThisLoad.add(spaceBasePath);
      setOnboardingFinishedSpace(spaceBasePath);
    }
    previousIsOnboarding.current = isOnboarding;
  }, [isOnboarding, spaceBasePath]);
  const onboardingFinishedThisLoad =
    onboardingFinishedSpace === spaceBasePath ||
    onboardingFinishedSpacesThisLoad.has(spaceBasePath);
  const introBannerDismissal = useIntroBannerDismissal();
  // The landing page owns the start investigation modal so the header's primary action can toggle it.
  const [isStartInvestigationOpen, setIsStartInvestigationOpen] = useState(false);
  const toggleStartInvestigation = useCallback(
    () => setIsStartInvestigationOpen((isOpen) => !isOpen),
    []
  );
  const closeStartInvestigation = useCallback(() => setIsStartInvestigationOpen(false), []);
  useEffect(() => {
    setIsStartInvestigationOpen(false);
  }, [pathname]);
  const isLandingContent =
    !canUseAutomationsPage && !isInvestigationsPage && !isOnboarding && !onboarding.isLoading;
  // Home and Investigations both show Investigate; the modal lives on this page, not the list.
  const canStartInvestigation =
    canManage &&
    (isLandingContent || isInvestigationsPage) &&
    nightshiftInvestigations?.investigationsClient != null;

  // Nightshift only works as its service account, so a space that is not set up shows the setup
  // step instead of the app. The page renders while the status loads (it is not waited for), and a
  // failed status read (e.g. missing privileges) does not block it.
  const requiresSetup = nightshiftEnabled && nightshiftInvestigations?.investigationsClient != null;
  const serviceAccount = useInvestigatorServiceAccount();
  const needsSetup =
    requiresSetup && serviceAccount.isSuccess && !isNightshiftSetUp(serviceAccount.data);
  useBreadcrumbs(
    [
      {
        href: basePath.prepend(NIGHTSHIFT_APP_ROUTE),
        text: i18n.translate('xpack.nightshift.breadcrumbs.linkText', {
          defaultMessage: 'nightshift',
        }),
        deepLinkId: NIGHTSHIFT_APP_ID,
      },
      ...(pathname.startsWith('/automations')
        ? [
            {
              ...(isAutomationDetailRoute && { href: automationsHref }),
              text: i18n.translate('xpack.nightshift.automations.breadcrumb', {
                defaultMessage: 'Automations',
              }),
            },
            ...(isAutomationDetailRoute && !pathname.includes('/runs') && !pathname.endsWith('/new')
              ? [
                  {
                    text: i18n.translate('xpack.nightshift.automations.detail.breadcrumb', {
                      defaultMessage: 'Automation details',
                    }),
                  },
                ]
              : []),
          ]
        : []),
      ...(isInvestigationsPage ? [{ text: INVESTIGATIONS_PAGE_TITLE }] : []),
      ...(isSettingsPage ? [{ text: SETTINGS_PAGE_TITLE }] : []),
      ...(isKnowledgePage ? [{ text: KNOWLEDGE_PAGE_TITLE }] : []),
      ...(isSourcesPage ? [{ text: SOURCES_PAGE_TITLE }] : []),
      ...(isDetectionPage ? [{ text: DETECTION_PAGE_TITLE }] : []),
      ...(isTeamsPage ? [{ text: TEAMS_PAGE_TITLE }] : []),
      ...(isServicesPage ? [{ text: SERVICES_PAGE_TITLE }] : []),
    ],
    { serverless }
  );

  // A scan finishing is announced on whichever page is open.
  useScanFinishedToasts();

  useExecutionContext(executionContext, {
    type: 'application',
    name: NIGHTSHIFT_APP_ID,
    page: getExecutionContextPage(pathname, canUseAutomationsPage),
  });

  useEffect(() => {
    if (!isAvailabilityLoading && !isAvailable) {
      application.navigateToApp(OBSERVABILITY_OVERVIEW_APP_ID);
    }
  }, [application, isAvailable, isAvailabilityLoading]);

  useEffect(() => {
    if (isSettingsPage && !canManageAndConfigure) {
      application.navigateToApp(NIGHTSHIFT_APP_ID);
    }
  }, [application, canManageAndConfigure, isSettingsPage]);

  if (!isAvailable) {
    return null;
  }

  if (isSettingsPage && !canManageAndConfigure) {
    return null;
  }

  const isDetectionWorkspaceFixedHeight = isDetectionPage && !isMobile;
  const pageBackground = getNightshiftPageBackground(euiTheme.colors);
  const pageBackgroundCss = css`
    background: ${pageBackground};
  `;

  // Until the space is set up, every page shows the regular onboarding, which starts at its
  // "Enable Elastic nightshift" step, for everyone: only admins can complete it.
  if (needsSetup) {
    return (
      <ObservabilityPageTemplate
        data-test-subj="nightshiftPage"
        restrictWidth={false}
        pageSectionProps={{ paddingSize: 'none', css: pageBackgroundCss }}
      >
        <NightshiftAppHeader page="landing" />
        <EuiPageTemplate.Section
          component="div"
          color="transparent"
          restrictWidth={ONBOARDING_MAX_WIDTH}
          paddingSize={sectionPaddingSize}
        >
          <SetupNightshiftOnboarding
            onFinish={finishOnboarding}
            introBannerDismissal={introBannerDismissal}
          />
        </EuiPageTemplate.Section>
      </ObservabilityPageTemplate>
    );
  }

  return (
    <>
      {/* What an agent chat writes (suggestions, wiki entries) shows on whatever page is open. */}
      {agentBuilder?.events ? <AgentActivityWatcher /> : null}
      <ObservabilityPageTemplate
        data-test-subj="nightshiftPage"
        restrictWidth={false}
        css={
          isDetectionWorkspaceFixedHeight
            ? css`
                height: 100%;
                min-height: 0;
                overflow: hidden;
              `
            : undefined
        }
        pageSectionProps={{
          paddingSize: 'none',
          css: css`
            background: ${pageBackground};
            ${
              isDetectionWorkspaceFixedHeight
                ? `
            min-height: 0;
            overflow: hidden;
          `
                : ''
            }
          `,
          ...(isDetectionWorkspaceFixedHeight
            ? {
                contentProps: {
                  css: css`
                    display: flex;
                    flex: 1 1 auto;
                    flex-direction: column;
                    min-height: 0;
                    height: 100%;
                  `,
                },
              }
            : {}),
        }}
      >
        {isSettingsPage ? (
          <Routes>
            <Route path="/settings/:tab?">
              <SettingsPage
                headerProps={{
                  onCustomContextClick: canViewCustomContext ? openCustomContextFlyout : undefined,
                }}
              />
            </Route>
          </Routes>
        ) : isDetectionPage ? (
          <Routes>
            <Route path="/detections/:tab?">
              <DetectionRoute
                headerProps={{
                  onSourcesClick: navigateToSources,
                  sourcesHref,
                  onSettingsClick: canManageAndConfigure ? navigateToDetectionSettings : undefined,
                  settingsHref: canManageAndConfigure ? detectionSettingsHref : undefined,
                }}
              />
            </Route>
          </Routes>
        ) : isSourcesPage ? (
          <Routes>
            <Route path="/sources/:sourceId?">
              <SourcesPage headerProps={{}} />
            </Route>
          </Routes>
        ) : isTeamsPage || isServicesPage ? (
          <OwnershipPage page={isTeamsPage ? 'teams' : 'services'} />
        ) : isKnowledgePage ? (
          <Routes>
            <Route path="/knowledge/:tab?">
              <KnowledgePage />
            </Route>
          </Routes>
        ) : (
          <>
            <NightshiftAppHeader
              page={
                isInvestigationsPage
                  ? 'investigations'
                  : canUseAutomationsPage
                    ? 'automations'
                    : 'landing'
              }
              onSettingsClick={
                canManageAndConfigure
                  ? canUseAutomationsPage
                    ? navigateToInvestigationSettings
                    : navigateToSettings
                  : undefined
              }
              settingsHref={
                canManageAndConfigure
                  ? canUseAutomationsPage
                    ? investigationSettingsHref
                    : settingsHref
                  : undefined
              }
              onStartInvestigationClick={
                canStartInvestigation ? toggleStartInvestigation : undefined
              }
              primaryAction={
                canUseAutomationsPage && canManage
                  ? {
                      id: 'nightshiftAutomationsCreate',
                      label: i18n.translate('xpack.nightshift.automations.header.create', {
                        defaultMessage: 'Create automation',
                      }),
                      iconType: 'plus',
                      testId: 'nightshiftAutomationsPageButton',
                      onClick: () => history.push('/automations/new'),
                    }
                  : undefined
              }
              actions={
                canUseAutomationsPage && suggestAutomationsAction
                  ? [suggestAutomationsAction]
                  : undefined
              }
            />
            <EuiPageTemplate.Section
              component="div"
              color="transparent"
              paddingSize={sectionPaddingSize}
              restrictWidth={
                canUseAutomationsPage || isInvestigationsPage
                  ? false
                  : isOnboarding || onboarding.isLoading
                    ? ONBOARDING_MAX_WIDTH
                    : '1000px'
              }
            >
              {isInvestigationsPage ? (
                <Routes>
                  <Route path="/investigations" component={InvestigationsPage} />
                </Routes>
              ) : canUseAutomationsPage ? (
                <Routes>
                  <Route path="/automations/:id/runs" component={AutomationsPage} />
                  <Route path="/automations/:id" component={AutomationsPage} />
                  <Route path="/automations" component={AutomationsPage} />
                </Routes>
              ) : isOnboarding ? (
                <NightshiftOnboarding
                  onFinish={finishOnboarding}
                  introBannerDismissal={introBannerDismissal}
                />
              ) : onboarding.isLoading ? (
                <EuiFlexGroup justifyContent="center" data-test-subj="nightshiftOnboardingLoading">
                  <EuiLoadingSpinner size="xl" />
                </EuiFlexGroup>
              ) : (
                <NightshiftApp
                  hideDetectionSetupBanner={onboardingFinishedThisLoad}
                  onStartInvestigation={
                    canStartInvestigation ? toggleStartInvestigation : undefined
                  }
                  onCreateAutomation={
                    canUseAutomations && canManage ? navigateToAutomations : undefined
                  }
                />
              )}
            </EuiPageTemplate.Section>
          </>
        )}
        {canStartInvestigation && isStartInvestigationOpen && (
          <StartInvestigationPanel onClose={closeStartInvestigation} />
        )}
        {canViewCustomContext && isCustomContextFlyoutOpen && (
          <CustomContextFlyout canEdit={canManage} onClose={closeCustomContextFlyout} />
        )}
      </ObservabilityPageTemplate>
    </>
  );
}
