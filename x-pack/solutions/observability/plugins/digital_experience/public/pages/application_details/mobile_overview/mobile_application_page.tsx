/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import { useHistory } from 'react-router-dom';
import { EuiPageSection } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { AppHeader } from '@kbn/app-header';
import type { AppHeaderBadge } from '@kbn/app-header';
import { APPLICATION_SOURCE } from '../../../../common/application_source';
import { toMobileAlertScope } from '../../../../common/mobile/mobile_filters';
import {
  MOBILE_APPLICATION_TAB_IDS,
  type ApplicationTabId,
  type MobileApplicationTabId,
  type MobileFramework,
  type MobilePlatform,
} from '../../../../common/types/applications';
import { useRouteBreadcrumb } from '../../../breadcrumbs/use_route_breadcrumb';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../../ebt_constants';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import { useApplicationsHref } from '../../../hooks/use_applications_href';
import { useEnvironment } from '../../../hooks/use_environment';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useShareAction } from '../../../hooks/use_share_action';
import {
  APPLICATIONS_LABEL,
  APPLICATION_TAB_LABELS,
  OPEN_IN_DISCOVER_LABEL,
  FRAMEWORK_LABELS,
  PLATFORM_LABELS,
} from '../../../labels';
import { AlertsTab } from '../../alerts/alerts_tab';
import { useCreateAlertMenuItem } from '../../alerts/use_create_alert_menu_item';
import { useCreateSloMenuItem } from '../../slos/use_create_slo_menu_item';
import { MobileCrashesTab } from '../mobile_crashes/mobile_crashes_tab';
import { MobileNetworkTab } from '../mobile_network/mobile_network_tab';
import { MobileSessionsTab } from '../mobile_sessions/mobile_sessions_tab';
import { MobileOverview } from './mobile_overview';
import { useIsDiscoverLocalOnly, useMobileDiscoverHref } from './use_mobile_discover_href';
import { useMobileKpis } from './use_mobile_kpis';
import { useMobileSummariesReady } from './use_mobile_summaries_ready';
import { useMobileKuery } from './use_mobile_kuery';

/** Mobile applications are EDOT data. */
const SOURCE = APPLICATION_SOURCE.otel;

const DISCOVER_EVENTS_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.openInDiscoverEventsTooltip',
  {
    defaultMessage:
      "Discover filters each event by its own network and country, while Overview and Crashes filter each session by its last ones, so Discover can list a session's events in part.",
  }
);

const DISCOVER_KUERY_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.openInDiscoverKueryTooltip',
  {
    defaultMessage:
      'Discover lists the events without the KQL query, which is on the fields of the summaries the tab reads.',
  }
);

/** The platforms the application reported on, as the header's badges. */
const platformBadges = (platforms: MobilePlatform[]): AppHeaderBadge[] =>
  platforms.map((platform) => ({
    label: PLATFORM_LABELS[platform],
    color: 'hollow',
    'data-test-subj': `digitalExperienceMobilePlatformBadge-${platform}`,
  }));

/** The framework the application is built with, if any, as a header badge. */
const frameworkBadges = (framework: MobileFramework | null | undefined): AppHeaderBadge[] =>
  framework
    ? [
        {
          label: FRAMEWORK_LABELS[framework],
          color: 'hollow',
          'data-test-subj': `digitalExperienceMobileFrameworkBadge-${framework}`,
        },
      ]
    : [];

const isMobileTab = (tab: ApplicationTabId): tab is MobileApplicationTabId =>
  MOBILE_APPLICATION_TAB_IDS.some((id) => id === tab);

// Discover's link reads this cluster's events; the views read the selected remote clusters too.
const OPEN_IN_DISCOVER_LOCAL_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.openInDiscoverLocalLabel',
  { defaultMessage: 'Open in Discover (this cluster)' }
);

/**
 * A mobile application's page, all its platforms: its header, with its platforms as badges and
 * Open in Discover as an action, as the Session page has it, and its Overview, Crashes and Network tabs.
 * The page fetches the KPIs for its platform badges and the Overview, refreshed from either tab.
 */
export function MobileApplicationPage({
  serviceName,
  selectedTab,
}: {
  serviceName: string;
  selectedTab: ApplicationTabId;
}) {
  const history = useHistory();
  const applicationsHref = useApplicationsHref();
  const { overviewHref, overviewPath, sessionsHref, crashesHref, networkHref, alertsHref } =
    useApplicationLinks(serviceName, SOURCE);
  const tabHrefs: Record<MobileApplicationTabId, string> = {
    overview: overviewHref,
    sessions: sessionsHref(),
    crashes: crashesHref,
    network: networkHref,
    alerts: alertsHref,
  };
  // A web application's tab isn't one of this page's: its URL is replaced by the Overview's.
  const tab: MobileApplicationTabId = isMobileTab(selectedTab) ? selectedTab : 'overview';
  const shareAction = useShareAction({ serviceName, source: SOURCE, tab });
  const discoverHref = useMobileDiscoverHref(serviceName, tab);
  const isDiscoverLocalOnly = useIsDiscoverLocalOnly();
  const kpisState = useMobileKpis(serviceName);
  const { readyKey } = useMobileSummariesReady();
  const { refresh: refreshKpis } = kpisState;
  // Summaries built since the KPIs were read: read them again, and the tabs with them.
  const refreshedKey = useRef(readyKey);
  useEffect(() => {
    if (refreshedKey.current !== readyKey) {
      refreshedKey.current = readyKey;
      refreshKpis();
    }
  }, [readyKey, refreshKpis]);
  const isUnsupportedTab = !isMobileTab(selectedTab);
  const { environment } = useEnvironment();
  const { filters } = useMobileFilters();
  const { kuery } = useMobileKuery(tab);
  const discoverTooltip = [
    // The Network tab's KQL query is on the request spans, which Discover keeps.
    tab !== 'network' && kuery !== undefined ? DISCOVER_KUERY_TOOLTIP : undefined,
    // The Network tab filters each request by its own network and country, as Discover does.
    tab !== 'network' && (filters.network || filters.country) ? DISCOVER_EVENTS_TOOLTIP : undefined,
  ]
    .filter(Boolean)
    .join(' ');
  // The Alerts tab shows the application's rules, not the view the filters narrow, so a rule from
  // there starts from the application alone.
  const alertScope = tab === 'alerts' ? toMobileAlertScope({}) : toMobileAlertScope(filters, kuery);
  const createAlertMenuItem = useCreateAlertMenuItem(
    isUnsupportedTab ? undefined : { serviceName, isMobile: true, environment, ...alertScope }
  );
  const createSloMenuItem = useCreateSloMenuItem(
    isUnsupportedTab
      ? undefined
      : { serviceName, isMobile: true, templateId: 'crash_free_sessions' }
  );
  useEffect(() => {
    if (isUnsupportedTab) {
      history.replace(overviewPath);
    }
  }, [history, isUnsupportedTab, overviewPath]);

  useRouteBreadcrumb([
    { text: serviceName, href: overviewHref },
    { text: APPLICATION_TAB_LABELS[tab] },
  ]);

  return (
    <>
      <AppHeader
        title={serviceName}
        back={{ href: applicationsHref, label: APPLICATIONS_LABEL }}
        share={shareAction}
        badges={[
          ...platformBadges(kpisState.kpis?.platforms ?? []),
          ...frameworkBadges(kpisState.kpis?.framework),
        ]}
        menu={{
          items: [
            ...(discoverHref
              ? [
                  {
                    id: 'openInDiscover',
                    order: 1,
                    label: isDiscoverLocalOnly
                      ? OPEN_IN_DISCOVER_LOCAL_LABEL
                      : OPEN_IN_DISCOVER_LABEL,
                    iconType: 'discoverApp',
                    href: discoverHref,
                    tooltipContent: discoverTooltip || undefined,
                    testId: 'digitalExperienceMobileOpenInDiscover',
                    ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER },
                  },
                ]
              : []),
            ...(createAlertMenuItem ? [createAlertMenuItem] : []),
            ...(createSloMenuItem ? [createSloMenuItem] : []),
          ],
        }}
        tabs={MOBILE_APPLICATION_TAB_IDS.map((id) => ({
          id,
          label: APPLICATION_TAB_LABELS[id],
          isSelected: id === tab,
          href: tabHrefs[id],
          'data-test-subj': `digitalExperienceTab-${id}`,
        }))}
      />
      {!isUnsupportedTab && (
        <EuiPageSection paddingSize="m" restrictWidth={false}>
          {tab === 'sessions' ? (
            <MobileSessionsTab key={readyKey} serviceName={serviceName} />
          ) : tab === 'crashes' ? (
            <MobileCrashesTab key={readyKey} serviceName={serviceName} kpisState={kpisState} />
          ) : tab === 'network' ? (
            // Reads the traces, not the summaries, so a finished summary build doesn't reload it.
            <MobileNetworkTab serviceName={serviceName} kpisState={kpisState} />
          ) : tab === 'alerts' ? (
            <AlertsTab serviceName={serviceName} isMobile platforms={kpisState.kpis?.platforms} />
          ) : (
            <MobileOverview key={readyKey} serviceName={serviceName} kpisState={kpisState} />
          )}
        </EuiPageSection>
      )}
    </>
  );
}
