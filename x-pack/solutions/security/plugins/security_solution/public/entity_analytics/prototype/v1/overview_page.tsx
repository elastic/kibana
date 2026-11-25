/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EntityAnalyticsOverviewPage } from '../../pages/entity_analytics_overview_page';
import { RiskPostureCardV1 } from './risk_posture_card';

/** v.1 Overview: the v.0 page with the reworked top panel. */
export const EntityAnalyticsOverviewPageV1: React.FC = () => (
  <EntityAnalyticsOverviewPage RiskPosture={RiskPostureCardV1} />
);
