/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EntityAnalyticsRiskLandscapePage } from '../../pages/entity_analytics_risk_landscape_page';
import { RISK_GRAPH_PAGE_TITLE } from '../../pages/translations';
import { SpotlightCanvasV1 } from './risk_landscape/spotlight_canvas';

/**
 * v.1 Risk graph: the v.0 Risk landscape page, renamed, with the reworked spotlight canvas and the
 * Overview's header.
 */
export const EntityAnalyticsRiskLandscapePageV1: React.FC = () => (
  <EntityAnalyticsRiskLandscapePage
    Canvas={SpotlightCanvasV1}
    title={RISK_GRAPH_PAGE_TITLE}
    overviewHeader
  />
);
