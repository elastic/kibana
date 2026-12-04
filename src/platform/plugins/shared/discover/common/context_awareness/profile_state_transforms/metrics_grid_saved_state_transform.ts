/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DiscoverTabType } from '@kbn/discover-session-constants';
import { METRICS_GRID_SETTINGS_DEFAULTS, METRICS_GRID_SORT_DEFAULTS } from '@kbn/discover-utils';
import { createProfileSavedStateTransform } from '../profile_state';
import { METRICS_STATE_DEF } from '../profile_state_definitions/metrics_grid_profile_state';

export const METRICS_GRID_SAVED_STATE_TRANSFORM = createProfileSavedStateTransform({
  tabType: DiscoverTabType.Metrics,
  stateDefinitions: [METRICS_STATE_DEF],
  toSavedState: ([settings]) => ({
    dimensions: settings.dimensions,
    searchTerm: settings.searchTerm,
    counterAggregation: settings.counterAggregation,
    gaugeAggregation: settings.gaugeAggregation,
    histogramPercentile: settings.histogramPercentile,
    histogramVisualization: settings.histogramVisualization,
    showExemplars: settings.showExemplars,
    gridSortField: settings.sortField,
    gridSortDirection: settings.sortDirection,
  }),
  // Settings added after a session was saved come back undefined, which is why they are optional in
  // the saved object. Fall back to their defaults rather than leaving them unset, so that restoring
  // a session replaces what is on screen instead of silently keeping it. Tab initialization applies
  // URL state after this result, so a shared link still wins over the defaults filled in here.
  fromSavedState: ({
    gridSortField,
    gridSortDirection,
    histogramVisualization,
    showExemplars,
    ...settings
  }) => {
    return [
      {
        ...settings,
        sortField: gridSortField ?? METRICS_GRID_SORT_DEFAULTS.sortField,
        sortDirection: gridSortDirection ?? METRICS_GRID_SORT_DEFAULTS.sortDirection,
        histogramVisualization:
          histogramVisualization ?? METRICS_GRID_SETTINGS_DEFAULTS.histogramVisualization,
        showExemplars: showExemplars ?? METRICS_GRID_SETTINGS_DEFAULTS.showExemplars,
      },
    ];
  },
});
