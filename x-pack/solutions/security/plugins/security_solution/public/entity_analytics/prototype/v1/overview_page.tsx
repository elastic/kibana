/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EntityAnalyticsOverviewPage } from '../../pages/entity_analytics_overview_page';
import { OverviewLayoutProvider, type OverviewLayout } from '../../pages/overview/overview_parts';
import { RiskPostureCardV1 } from './risk_posture_card';
import { RiskiestEntitiesCardV1 } from './riskiest_entities_card';
import { OverviewSearchBarV1 } from './overview_search_bar';
import { useLast30DaysByDefault } from './default_time_range';

/**
 * Roomier panels than v.0: insets of 16px vertically and 24px horizontally instead of 12px, air
 * between title and description, no footer links under Riskiest entities and Needs attention, and
 * a borderless coverage strip on a subdued background. Beyond layout: the counts in the metric
 * cards' numeric typeface, every panel reporting on the Security time range, "Generate AI brief"
 * as the header's primary action, linked signal names in Needs attention, and risk distribution
 * bars in Watchlists and Asset criticality.
 */
const LAYOUT: OverviewLayout = {
  panelPadding: 'base',
  panelPaddingHorizontal: 'l',
  titleGap: 'xs',
  hideCardFooters: true,
  subduedCoverage: true,
  numericMetricFont: true,
  followTimeRange: true,
  aiBriefPrimaryAction: true,
  signalNameLinks: true,
  signalRiskGraphAction: true,
  riskDistributionBars: true,
  tightHeaderGap: true,
  coverageActions: true,
};

/**
 * v.1 Overview: the v.0 page with the All entities search bar on top, the reworked top panel, the
 * scrolling Riskiest entities list and roomier, footerless panels.
 */
export const EntityAnalyticsOverviewPageV1: React.FC = () => {
  useLast30DaysByDefault();
  return (
    <OverviewLayoutProvider value={LAYOUT}>
      <EntityAnalyticsOverviewPage
        TopBar={OverviewSearchBarV1}
        RiskPosture={RiskPostureCardV1}
        RiskiestEntities={RiskiestEntitiesCardV1}
      />
    </OverviewLayoutProvider>
  );
};
