/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EntityAnalyticsNewHomePage } from '../../pages/entity_analytics_new_home_page';
import {
  AllEntitiesOptionsProvider,
  type AllEntitiesPrototypeOptions,
} from '../all_entities_options';
import { useLast30DaysByDefault } from './time_range_picker';

const OPTIONS: AllEntitiesPrototypeOptions = {
  kibanaDatePicker: true,
  genericComparisonLabel: true,
  neutralPinnedIcon: true,
  faceliftGroupRecordColors: true,
  riskGraphActionLabel: true,
  huntWithAiInHeader: true,
};

/**
 * v.1 All entities: the v.0 page with the standard Kibana date picker in the search bar (sharing
 * its range with the Overview, last 30 days to start with), "vs. previous period" on the tiles,
 * "Hunt with AI" as the header's primary action and no "Generate AI brief", and in the table a
 * text-coloured pin for pinned entities, "Investigate in risk graph" for the graph action and the
 * facelift colours for the records of an expanded resolved entity.
 */
export const EntityAnalyticsAllEntitiesPageV1: React.FC = () => {
  useLast30DaysByDefault();
  return (
    <AllEntitiesOptionsProvider value={OPTIONS}>
      <EntityAnalyticsNewHomePage />
    </AllEntitiesOptionsProvider>
  );
};
