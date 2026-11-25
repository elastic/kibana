/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EntityAnalyticsRiskLandscapePage } from '../../pages/entity_analytics_risk_landscape_page';
import { SpotlightCanvasV1 } from './risk_landscape/spotlight_canvas';

/** v.1 Risk landscape: the v.0 page with the reworked spotlight canvas. */
export const EntityAnalyticsRiskLandscapePageV1: React.FC = () => (
  <EntityAnalyticsRiskLandscapePage Canvas={SpotlightCanvasV1} />
);
