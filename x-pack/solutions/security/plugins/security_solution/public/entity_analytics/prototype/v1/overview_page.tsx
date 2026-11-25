/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EntityAnalyticsOverviewPage } from '../../pages/entity_analytics_overview_page';
import {
  OverviewSpacingProvider,
  type OverviewSpacing,
} from '../../pages/overview/overview_parts';
import { RiskPostureCardV1 } from './risk_posture_card';

/** Roomier panels than v.0: 16px insets instead of 12px, and air between title and description. */
const SPACING: OverviewSpacing = { panelPadding: 'base', titleGap: 'xs' };

/** v.1 Overview: the v.0 page with the reworked top panel and roomier panels. */
export const EntityAnalyticsOverviewPageV1: React.FC = () => (
  <OverviewSpacingProvider value={SPACING}>
    <EntityAnalyticsOverviewPage RiskPosture={RiskPostureCardV1} />
  </OverviewSpacingProvider>
);
