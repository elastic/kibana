/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import { StreamsTelemetryClient } from './client';
import { createDefaultUnit } from '../services/unit_repository';
import {
  createUnitSource,
  withUnitSources,
} from '../components/streams_layout/sources/source_models';
import { UNIT_EVENT_TYPES } from './unit_constants';

const createAnalytics = () => ({ reportEvent: jest.fn() });

describe('StreamsTelemetryClient unit events', () => {
  let analytics: ReturnType<typeof createAnalytics>;
  let client: StreamsTelemetryClient;

  beforeEach(() => {
    analytics = createAnalytics();
    client = new StreamsTelemetryClient(analytics as unknown as AnalyticsServiceSetup);
  });

  const cases: Array<[string, () => void, string, object]> = [
    [
      'trackNewExperienceCalloutDismissed',
      () => client.trackNewExperienceCalloutDismissed({ seconds_visible: 3 }),
      UNIT_EVENT_TYPES.newExperienceCalloutDismissed,
      { seconds_visible: 3 },
    ],
    [
      'trackSourceCreateStarted',
      () => client.trackSourceCreateStarted({ entry_point: 'map' }),
      UNIT_EVENT_TYPES.sourceCreateStarted,
      { entry_point: 'map' },
    ],
    [
      'trackSourceCreateCancelled',
      () => client.trackSourceCreateCancelled({ source_type: 'otlp', last_step: 'form' }),
      UNIT_EVENT_TYPES.sourceCreateCancelled,
      { source_type: 'otlp', last_step: 'form' },
    ],
    [
      'trackSourceCreated',
      () => client.trackSourceCreated({ source_type: 'bulk', instances_of_type: 2 }),
      UNIT_EVENT_TYPES.sourceCreated,
      { source_type: 'bulk', instances_of_type: 2 },
    ],
    [
      'trackSourceCredentialsCopied',
      () => client.trackSourceCredentialsCopied({ source_type: 'otlp', field: 'key' }),
      UNIT_EVENT_TYPES.sourceCredentialsCopied,
      { source_type: 'otlp', field: 'key' },
    ],
    [
      'trackDestinationCreateStarted',
      () => client.trackDestinationCreateStarted({ entry_point: 'destinations_tab' }),
      UNIT_EVENT_TYPES.destinationCreateStarted,
      { entry_point: 'destinations_tab' },
    ],
    [
      'trackDestinationCreateCancelled',
      () => client.trackDestinationCreateCancelled({ last_step: 'error' }),
      UNIT_EVENT_TYPES.destinationCreateCancelled,
      { last_step: 'error' },
    ],
    [
      'trackDestinationCreated',
      () =>
        client.trackDestinationCreated({
          storage_type: 'local_elasticsearch',
          writing_mode: 'automatic',
          destinations_of_type: 1,
        }),
      UNIT_EVENT_TYPES.destinationCreated,
      { storage_type: 'local_elasticsearch', writing_mode: 'automatic', destinations_of_type: 1 },
    ],
    [
      'trackRoutingNodeAdded',
      () => client.trackRoutingNodeAdded({ condition_count: 0, destination_count: 1 }),
      UNIT_EVENT_TYPES.routingNodeAdded,
      { condition_count: 0, destination_count: 1 },
    ],
    [
      'trackProcessingStepAdded',
      () => client.trackProcessingStepAdded({ processor_types: ['set'], processor_count: 1 }),
      UNIT_EVENT_TYPES.processingStepAdded,
      { processor_types: ['set'], processor_count: 1 },
    ],
    [
      'trackConfigSaveAttempted',
      () => client.trackConfigSaveAttempted({ surface: 'canvas', changed_node_types: ['source'] }),
      UNIT_EVENT_TYPES.configSaveAttempted,
      { surface: 'canvas', changed_node_types: ['source'] },
    ],
    [
      'trackConfigSaved',
      () => client.trackConfigSaved({ surface: 'canvas', changed_node_types: ['source'] }),
      UNIT_EVENT_TYPES.configSaved,
      { surface: 'canvas', changed_node_types: ['source'] },
    ],
    [
      'trackConfigSaveFailed',
      () =>
        client.trackConfigSaveFailed({
          stage: 'persist',
          error_codes: ['request_failed'],
          error_count: 1,
          surface: 'canvas',
        }),
      UNIT_EVENT_TYPES.configSaveFailed,
      { stage: 'persist', error_codes: ['request_failed'], error_count: 1, surface: 'canvas' },
    ],
    [
      'trackConfigDiscarded',
      () => client.trackConfigDiscarded({ surface: 'canvas', changed_node_types: [] }),
      UNIT_EVENT_TYPES.configDiscarded,
      { surface: 'canvas', changed_node_types: [] },
    ],
    [
      'trackMapViewed',
      () =>
        client.trackMapViewed({
          mode: 'editing',
          source_count: 1,
          destination_count: 1,
          node_count: 3,
          error_node_count: 0,
        }),
      UNIT_EVENT_TYPES.mapViewed,
      {
        mode: 'editing',
        source_count: 1,
        destination_count: 1,
        node_count: 3,
        error_node_count: 0,
      },
    ],
    [
      'trackNodeOpened',
      () => client.trackNodeOpened({ node_type: 'source', status: 'healthy' }),
      UNIT_EVENT_TYPES.nodeOpened,
      { node_type: 'source', status: 'healthy' },
    ],
    [
      'trackDestinationExistingOpened',
      () => client.trackDestinationExistingOpened({ target: 'index' }),
      UNIT_EVENT_TYPES.destinationExistingOpened,
      { target: 'index' },
    ],
  ];

  it.each(cases)('%s reports its event type with the given props', (_name, call, type, props) => {
    call();
    expect(analytics.reportEvent).toHaveBeenCalledTimes(1);
    expect(analytics.reportEvent).toHaveBeenCalledWith(type, props);
  });

  it('swallows an error thrown by reportEvent', () => {
    analytics.reportEvent.mockImplementation(() => {
      throw new Error('schema');
    });
    expect(() =>
      client.trackConfigSaved({ surface: 'canvas', changed_node_types: [] })
    ).not.toThrow();
  });

  describe('trackPageViewed', () => {
    it('reports the first page view with the resolved entry point and every later one as in_app', () => {
      const pageClient = new StreamsTelemetryClient(analytics as unknown as AnalyticsServiceSetup, {
        previousAppId: 'discover',
        navigationType: 'navigate',
      });

      pageClient.trackPageViewed({ page: 'map' });
      pageClient.trackPageViewed({ page: 'sources' });

      expect(analytics.reportEvent).toHaveBeenNthCalledWith(1, UNIT_EVENT_TYPES.pageViewed, {
        page: 'map',
        entry_point: 'navigation',
        from_app: 'discover',
      });
      expect(analytics.reportEvent).toHaveBeenNthCalledWith(2, UNIT_EVENT_TYPES.pageViewed, {
        page: 'sources',
        entry_point: 'in_app',
      });
    });

    it('reports the onboarding tag on the first page view', () => {
      const pageClient = new StreamsTelemetryClient(analytics as unknown as AnalyticsServiceSetup, {
        taggedEntryPoint: 'onboarding',
        navigationType: 'navigate',
      });

      pageClient.trackPageViewed({ page: 'map' });

      expect(analytics.reportEvent).toHaveBeenCalledWith(UNIT_EVENT_TYPES.pageViewed, {
        page: 'map',
        entry_point: 'onboarding',
      });
    });
  });

  describe('trackCreatedComponents', () => {
    it('reports one created event per new source', () => {
      const before = createDefaultUnit();
      const after = withUnitSources(before, [
        createUnitSource({ id: 'a', name: 'A', type: 'otlp' }),
        createUnitSource({ id: 'b', name: 'B', type: 'otlp' }),
      ]);

      client.trackCreatedComponents(before, after);

      expect(analytics.reportEvent.mock.calls).toEqual([
        [UNIT_EVENT_TYPES.sourceCreated, { source_type: 'otlp', instances_of_type: 2 }],
        [UNIT_EVENT_TYPES.sourceCreated, { source_type: 'otlp', instances_of_type: 2 }],
      ]);
    });

    it('reports nothing when nothing is new', () => {
      const unit = createDefaultUnit();

      client.trackCreatedComponents(unit, unit);

      expect(analytics.reportEvent).not.toHaveBeenCalled();
    });
  });
});
