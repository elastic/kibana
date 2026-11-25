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

/**
 * Roomier panels than v.0: 16px insets instead of 12px, air between title and description, and no
 * footer links under Riskiest entities and Needs attention.
 */
const LAYOUT: OverviewLayout = { panelPadding: 'base', titleGap: 'xs', hideCardFooters: true };

/** v.1 Overview: the v.0 page with the reworked top panel and roomier, footerless panels. */
export const EntityAnalyticsOverviewPageV1: React.FC = () => (
  <OverviewLayoutProvider value={LAYOUT}>
    <EntityAnalyticsOverviewPage RiskPosture={RiskPostureCardV1} />
  </OverviewLayoutProvider>
);
