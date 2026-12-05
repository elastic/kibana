/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useDeepEqualSelector } from '../../../common/hooks/use_selector';
import { inputsSelectors } from '../../../common/store/inputs';
import { toPresetRange } from '../../components/home/queries/time_range';
import { EntityAnalyticsRiskLandscapePage } from '../../pages/entity_analytics_risk_landscape_page';
import { RISK_GRAPH_PAGE_TITLE } from '../../pages/translations';
import { useLast30DaysByDefault } from './default_time_range';
import { SpotlightCanvasV1 } from './risk_landscape/spotlight_canvas';

/**
 * v.1 Risk graph: the v.0 Risk landscape page, renamed, with the reworked spotlight canvas and the
 * Overview's header. The entities to step through can be any of the Needs attention signals, over
 * the same time range as the Overview's, so both pages count the same entities. The canvas keeps
 * reaching the bottom of the page as the page around it settles.
 */
export const EntityAnalyticsRiskLandscapePageV1: React.FC = () => {
  useLast30DaysByDefault();
  const { from, to } = useDeepEqualSelector(inputsSelectors.globalTimeRangeSelector);
  return (
    <EntityAnalyticsRiskLandscapePage
      Canvas={SpotlightCanvasV1}
      title={RISK_GRAPH_PAGE_TITLE}
      overviewHeader
      entitySets
      signalRange={toPresetRange(from, to)}
      followPageLayout
    />
  );
};
