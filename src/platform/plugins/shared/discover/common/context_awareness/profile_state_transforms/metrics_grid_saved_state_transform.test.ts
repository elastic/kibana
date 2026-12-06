/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DiscoverTabType } from '@kbn/discover-session-constants';
import { ProfileStateRegistry } from '../profile_state';
import { METRICS_STATE_DEF } from '../profile_state_definitions/metrics_grid_profile_state';
import { METRICS_GRID_SAVED_STATE_TRANSFORM } from './metrics_grid_saved_state_transform';

const createRegistry = () => {
  const registry = new ProfileStateRegistry();
  registry.registerDefinition(METRICS_STATE_DEF);
  registry.registerTransform(METRICS_GRID_SAVED_STATE_TRANSFORM);
  return registry;
};

describe('METRICS_GRID_SAVED_STATE_TRANSFORM', () => {
  it('saves and restores grid settings', () => {
    const registry = createRegistry();
    const savedState = registry.toSavedState(DiscoverTabType.Metrics, {
      metricsState: {
        counterAggregation: 'max',
        gaugeAggregation: 'min',
        histogramPercentile: 'p50',
        dimensions: ['host.name'],
        searchTerm: 'bytes',
        sortField: 'recency',
        sortDirection: 'desc',
      },
    });

    expect(savedState).toEqual({
      type: DiscoverTabType.Metrics,
      counterAggregation: 'max',
      gaugeAggregation: 'min',
      histogramPercentile: 'p50',
      histogramVisualization: 'lnsHeatmap',
      showExemplars: false,
      dimensions: ['host.name'],
      searchTerm: 'bytes',
      gridSortField: 'recency',
      gridSortDirection: 'desc',
    });
    expect(registry.fromSavedState(savedState)).toEqual({
      metricsState: {
        counterAggregation: 'max',
        gaugeAggregation: 'min',
        histogramPercentile: 'p50',
        histogramVisualization: 'lnsHeatmap',
        showExemplars: false,
        dimensions: ['host.name'],
        searchTerm: 'bytes',
        sortField: 'recency',
        sortDirection: 'desc',
      },
    });
  });

  it('restores the default sort for a session saved before sort was persisted', () => {
    expect(
      createRegistry().fromSavedState({
        type: DiscoverTabType.Metrics,
        counterAggregation: 'max',
        gaugeAggregation: 'min',
        histogramPercentile: 'p50',
        dimensions: ['host.name'],
        searchTerm: 'bytes',
      })
    ).toEqual({
      metricsState: {
        counterAggregation: 'max',
        gaugeAggregation: 'min',
        histogramPercentile: 'p50',
        histogramVisualization: 'lnsHeatmap',
        showExemplars: false,
        dimensions: ['host.name'],
        searchTerm: 'bytes',
        sortField: 'alphabetically',
        sortDirection: 'asc',
      },
    });
  });

  it('replaces the current sort with the default when resetting to a session without sort fields', () => {
    const registry = createRegistry();
    const currentState = {
      metricsState: { sortField: 'recency', sortDirection: 'desc' },
    } as const;
    const restored = registry.fromSavedState({
      type: DiscoverTabType.Metrics,
      counterAggregation: 'sum',
      gaugeAggregation: 'avg',
      histogramPercentile: 'p95',
      dimensions: [],
      searchTerm: '',
    });

    expect(registry.mergeState(currentState, restored).metricsState).toMatchObject({
      sortField: 'alphabetically',
      sortDirection: 'asc',
    });
  });

  it('saves and restores histogram distribution', () => {
    const registry = createRegistry();
    const savedState = registry.toSavedState(DiscoverTabType.Metrics, {
      metricsState: {
        histogramVisualization: 'lnsHeatmap',
      },
    });

    expect(savedState).toMatchObject({ histogramVisualization: 'lnsHeatmap' });
    expect(registry.fromSavedState(savedState).metricsState).toMatchObject({
      histogramVisualization: 'lnsHeatmap',
    });
  });

  it('restores the default histogram visualization when a saved session predates it', () => {
    const registry = createRegistry();
    const currentState = {
      metricsState: { histogramVisualization: 'lnsXY' as const },
    };
    const restored = registry.fromSavedState({
      type: DiscoverTabType.Metrics,
      counterAggregation: 'sum',
      gaugeAggregation: 'avg',
      histogramPercentile: 'p95',
      dimensions: [],
      searchTerm: '',
    });

    expect(restored.metricsState).toMatchObject({ histogramVisualization: 'lnsHeatmap' });
    expect(registry.mergeState(currentState, restored).metricsState).toMatchObject({
      histogramVisualization: 'lnsHeatmap',
    });
  });

  it('saves and restores the exemplars setting', () => {
    const registry = createRegistry();
    const savedState = registry.toSavedState(DiscoverTabType.Metrics, {
      metricsState: { showExemplars: true },
    });

    expect(savedState).toMatchObject({ showExemplars: true });
    expect(registry.fromSavedState(savedState).metricsState).toMatchObject({
      showExemplars: true,
    });
  });

  it('restores the default exemplars setting when a saved session predates it', () => {
    const registry = createRegistry();
    const currentState = { metricsState: { showExemplars: true as const } };
    const restored = registry.fromSavedState({
      type: DiscoverTabType.Metrics,
      counterAggregation: 'sum',
      gaugeAggregation: 'avg',
      histogramPercentile: 'p95',
      dimensions: [],
      searchTerm: '',
    });

    expect(restored.metricsState).toMatchObject({ showExemplars: false });
    expect(registry.mergeState(currentState, restored).metricsState).toMatchObject({
      showExemplars: false,
    });
  });

  it('expands grid setting defaults when saving', () => {
    expect(createRegistry().toSavedState(DiscoverTabType.Metrics, {})).toEqual({
      type: DiscoverTabType.Metrics,
      counterAggregation: 'sum',
      gaugeAggregation: 'avg',
      histogramPercentile: 'p95',
      histogramVisualization: 'lnsHeatmap',
      showExemplars: false,
      dimensions: [],
      searchTerm: '',
      gridSortField: 'alphabetically',
      gridSortDirection: 'asc',
    });
  });
});
