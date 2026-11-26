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

const OPTIONS: AllEntitiesPrototypeOptions = {
  kibanaDatePicker: true,
  genericComparisonLabel: true,
  neutralPinnedIcon: true,
  faceliftGroupRecordColors: true,
};

/**
 * v.1 All entities: the v.0 page with the standard Kibana date picker in the search bar,
 * "vs. previous period" on the tiles, and in the table a text-coloured pin for pinned entities and
 * the facelift colours for the records of an expanded resolved entity.
 */
export const EntityAnalyticsAllEntitiesPageV1: React.FC = () => (
  <AllEntitiesOptionsProvider value={OPTIONS}>
    <EntityAnalyticsNewHomePage />
  </AllEntitiesOptionsProvider>
);
