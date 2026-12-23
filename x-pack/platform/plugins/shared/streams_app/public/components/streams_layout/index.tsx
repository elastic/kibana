/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { AppHeaderTab } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { useKibana } from '../../hooks/use_kibana';
import { rememberClassicTabOrigin } from '../../hooks/use_streams_home_link';
import { useStreamsAppParams } from '../../hooks/use_streams_app_params';
import { useStreamsAppRouter } from '../../hooks/use_streams_app_router';
import { useStreamsPrivileges } from '../../hooks/use_streams_privileges';
import { useTimeRange } from '../../hooks/use_time_range';
import { RedirectTo } from '../redirect_to';
import { StreamsAppHeader, StreamsAppPageTemplate } from '../streams_app_page_template';
import { defaultStreamsLayoutTab, isStreamsLayoutTab, STREAMS_LAYOUT_TABS } from './tab_ids';
import { streamsLayoutTabs } from './tabs';
import { UnitNotFoundPrompt } from './unit_not_found_prompt';
import { useUnitCheck } from './use_unit_check';

const techPreviewBadge = {
  iconType: 'flask',
  tooltip: i18n.translate('xpack.streams.technicalPreviewLabel', {
    defaultMessage: 'Technical preview',
  }),
};

/**
 * Top-level tabbed layout for Streams. It owns the tab bar and delegates each
 * tab's content to the matching entry in the tab registry.
 */
export function StreamsLayout() {
  const {
    path: { unitId, tab },
  } = useStreamsAppParams('/v2/unit/{unitId}/{tab}');
  const router = useStreamsAppRouter();
  const { rangeFrom, rangeTo } = useTimeRange();
  const { access, v2 } = useStreamsPrivileges();
  const {
    services: { telemetryClient },
  } = useKibana();
  const unitCheck = useUnitCheck(unitId);
  const showClassic = access.legacy;

  // No cleanup: opening a stream unmounts the layout, and the flag has to survive that.
  // AppRoot clears it when Streams itself unmounts.
  useEffect(() => {
    rememberClassicTabOrigin(tab === 'classic' ? unitId : undefined);
  }, [tab, unitId]);

  const hasV2Access = access.v2;
  const canManage = v2.manage;
  const visibleTabs = useMemo(
    () => STREAMS_LAYOUT_TABS.filter((tabId) => showClassic || tabId !== 'classic'),
    [showClassic]
  );
  // Telemetry waits for the tab to render: a tab that owns its header skips the unit check.
  const isTabShown =
    hasV2Access &&
    isStreamsLayoutTab(tab) &&
    visibleTabs.includes(tab) &&
    (streamsLayoutTabs[tab].ownsHeader || unitCheck === 'ready');

  useEffect(() => {
    if (!isTabShown) return;
    telemetryClient.setUnitContext({ unitId, canManage });
    return () => telemetryClient.clearUnitContext();
  }, [telemetryClient, isTabShown, unitId, canManage]);

  const appHeaderTabs = useMemo<AppHeaderTab[]>(
    () =>
      visibleTabs.map((tabId) => {
        const { label, techPreview } = streamsLayoutTabs[tabId];
        return {
          id: tabId,
          label,
          href: router.link('/v2/unit/{unitId}/{tab}', {
            path: { unitId, tab: tabId },
            query: { rangeFrom, rangeTo },
          }),
          isSelected: tab === tabId,
          'data-test-subj': `streamsLayoutTab-${tabId}`,
          ...(techPreview ? { badge: techPreviewBadge } : {}),
        };
      }),
    [visibleTabs, unitId, tab, router, rangeFrom, rangeTo]
  );

  // Keyed by unit and tab, so flyout URL changes and StrictMode re-runs report nothing.
  const lastReportedPage = useRef<string>();
  useEffect(() => {
    if (!isTabShown || !isStreamsLayoutTab(tab)) {
      // A confirmed missing unit ends the visit, so coming back reports again. Checking does not.
      if (unitCheck === 'notFound') lastReportedPage.current = undefined;
      return;
    }
    const pageKey = `${unitId}/${tab}`;
    if (lastReportedPage.current === pageKey) return;
    lastReportedPage.current = pageKey;
    telemetryClient.trackPageViewed({ page: tab });
  }, [telemetryClient, isTabShown, unitId, tab, unitCheck]);

  if (!access.v2) {
    return <RedirectTo path="/" />;
  }

  // Runs before the unit check so a bad tab never shows the unit not-found prompt first.
  if (!isStreamsLayoutTab(tab) || !visibleTabs.includes(tab)) {
    return (
      <RedirectTo
        path="/v2/unit/{unitId}/{tab}"
        params={{ path: { tab: defaultStreamsLayoutTab(showClassic) } }}
      />
    );
  }

  const { Component, noPadding, ownsHeader } = streamsLayoutTabs[tab];
  if (ownsHeader) {
    return <Component tabs={appHeaderTabs} />;
  }

  const title = i18n.translate('xpack.streams.streamsLayout.pageHeaderTitle', {
    defaultMessage: 'Streams',
  });
  const description = i18n.translate('xpack.streams.streamsLayout.pageHeaderDescription', {
    defaultMessage: 'Route, process, and manage your data streams from source to destination.',
  });

  if (unitCheck !== 'ready') {
    return (
      <>
        <StreamsAppHeader title={title} description={description} />
        {unitCheck === 'checking' ? (
          <StreamsAppPageTemplate.EmptyPrompt
            data-test-subj="streamsUnitCheckLoading"
            icon={<EuiLoadingSpinner size="xl" />}
          />
        ) : (
          <UnitNotFoundPrompt unitId={unitId} />
        )}
      </>
    );
  }

  const body = (
    <StreamsAppPageTemplate.Body noPadding={noPadding} paddingSize="m">
      {/* The tab machines read the unit loader once, so a new unit needs a fresh mount. */}
      <Component key={unitId} />
    </StreamsAppPageTemplate.Body>
  );

  return (
    <>
      <StreamsAppHeader title={title} description={description} tabs={appHeaderTabs} />
      {body}
    </>
  );
}
