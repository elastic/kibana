/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import { reportPerformanceMetricEvent } from '@kbn/ebt-tools';
import type { IngestStreamLifecycle } from '@kbn/streams-schema';
import type {
  StreamsAIGrokSuggestionAcceptedProps,
  StreamsAIGrokSuggestionLatencyProps,
  StreamsAIDissectSuggestionAcceptedProps,
  StreamsAIDissectSuggestionLatencyProps,
  StreamsAttachmentClickEventProps,
  StreamsAttachmentCountProps,
  StreamsAttachmentLinkChangedProps,
  StreamsAttachmentFlyoutOpenedProps,
  StreamsAttachmentFlyoutActionProps,
  StreamsChildStreamCreatedProps,
  StreamsProcessingSavedProps,
  StreamsSchemaUpdatedProps,
  WiredStreamsStatusChangedProps,
  StreamsFeatureIdentificationSavedProps,
  StreamsFeatureIdentificationDeletedProps,
  StreamsProcessingSimulationSamplesFetchLatencyProps,
  StreamsPartitioningSamplesFetchLatencyProps,
  StreamsTabVisitedProps,
} from './types';
import {
  STREAMS_AI_GROK_SUGGESTION_ACCEPTED_EVENT_TYPE,
  STREAMS_AI_GROK_SUGGESTION_LATENCY_EVENT_TYPE,
  STREAMS_AI_DISSECT_SUGGESTION_ACCEPTED_EVENT_TYPE,
  STREAMS_AI_DISSECT_SUGGESTION_LATENCY_EVENT_TYPE,
  STREAMS_ATTACHMENT_CLICK_EVENT_TYPE,
  STREAMS_ATTACHMENT_COUNT_EVENT_TYPE,
  STREAMS_ATTACHMENT_LINKED_EVENT_TYPE,
  STREAMS_ATTACHMENT_UNLINKED_EVENT_TYPE,
  STREAMS_ATTACHMENT_FLYOUT_OPENED_EVENT_TYPE,
  STREAMS_ATTACHMENT_FLYOUT_ACTION_EVENT_TYPE,
  STREAMS_CHILD_STREAM_CREATED_EVENT_TYPE,
  STREAMS_PROCESSING_SAVED_EVENT_TYPE,
  STREAMS_RETENTION_CHANGED_EVENT_TYPE,
  STREAMS_SCHEMA_UPDATED_EVENT_TYPE,
  STREAMS_WIRED_STREAMS_STATUS_CHANGED_EVENT_TYPE,
  STREAMS_FEATURE_IDENTIFICATION_SAVED_EVENT_TYPE,
  STREAMS_FEATURE_IDENTIFICATION_DELETED_EVENT_TYPE,
  STREAMS_PROCESSING_SIMULATION_SAMPLES_FETCH_LATENCY_EVENT_TYPE,
  STREAMS_PARTITIONING_SAMPLES_FETCH_LATENCY_EVENT_TYPE,
  STREAMS_TAB_VISITED_EVENT_TYPE,
} from './constants';

import type {
  StreamsConfigDiscardedProps,
  StreamsConfigSaveAttemptedProps,
  StreamsConfigSaveFailedProps,
  StreamsConfigSavedProps,
  StreamsDestinationCreateCancelledProps,
  StreamsDestinationCreateStartedProps,
  StreamsDestinationCreatedProps,
  StreamsDestinationExistingOpenedProps,
  StreamsMapViewedProps,
  StreamsNewExperienceCalloutDismissedProps,
  StreamsNodeOpenedProps,
  StreamsPageViewedProps,
  StreamsProcessingStepAddedProps,
  StreamsRoutingNodeAddedProps,
  StreamsSourceCreateCancelledProps,
  StreamsSourceCreateStartedProps,
  StreamsSourceCreatedProps,
  StreamsSourceCredentialsCopiedProps,
  StreamsUnitContext,
} from './unit_types';
import type { Unit } from '../services/unit_repository';
import { getCreatedComponents } from './created_components';
import { hashUnitId } from './hash_unit_id';
import { readNavigationType, resolveEntryPoint } from './entry_point';
import { UNIT_EVENT_TYPES } from './unit_constants';
import { safeTrack } from './safe_track';

interface StreamsTelemetryClientOptions {
  unitContext$?: BehaviorSubject<StreamsUnitContext>;
  taggedEntryPoint?: string;
  previousAppId?: string;
  navigationType?: string;
}

export class StreamsTelemetryClient {
  private readonly unitContext$: BehaviorSubject<StreamsUnitContext>;
  private readonly taggedEntryPoint?: string;
  private readonly previousAppId?: string;
  private readonly navigationType?: string;
  private hasReportedPageView = false;

  constructor(
    private readonly analytics: AnalyticsServiceSetup,
    {
      unitContext$ = new BehaviorSubject<StreamsUnitContext>({}),
      taggedEntryPoint,
      previousAppId,
      navigationType,
    }: StreamsTelemetryClientOptions = {}
  ) {
    this.unitContext$ = unitContext$;
    this.taggedEntryPoint = taggedEntryPoint;
    this.previousAppId = previousAppId;
    this.navigationType = navigationType;
  }

  public trackPageViewed({ page }: { page: StreamsPageViewedProps['page'] }) {
    const isFirstView = !this.hasReportedPageView;
    this.hasReportedPageView = true;
    safeTrack(() => {
      const { entry_point: entryPoint, from_app: fromApp } = resolveEntryPoint({
        isFirstView,
        navigationType: this.navigationType ?? readNavigationType(),
        taggedEntryPoint: this.taggedEntryPoint,
        previousAppId: this.previousAppId,
      });
      this.report(UNIT_EVENT_TYPES.pageViewed, {
        page,
        entry_point: entryPoint,
        ...(fromApp ? { from_app: fromApp } : {}),
      });
    });
  }

  public setUnitContext({ unitId, canManage }: { unitId: string; canManage: boolean }) {
    safeTrack(() =>
      this.unitContext$.next({
        unit_id: hashUnitId(unitId),
        user_role: canManage ? 'editor' : 'viewer',
      })
    );
  }

  public clearUnitContext() {
    this.unitContext$.next({});
  }

  private report<T extends object>(eventType: string, props: T) {
    safeTrack(() => this.analytics.reportEvent(eventType, props));
  }

  public trackNewExperienceCalloutDismissed(props: StreamsNewExperienceCalloutDismissedProps) {
    this.report(UNIT_EVENT_TYPES.newExperienceCalloutDismissed, props);
  }

  public trackSourceCreateStarted(props: StreamsSourceCreateStartedProps) {
    this.report(UNIT_EVENT_TYPES.sourceCreateStarted, props);
  }

  public trackSourceCreateCancelled(props: StreamsSourceCreateCancelledProps) {
    this.report(UNIT_EVENT_TYPES.sourceCreateCancelled, props);
  }

  public trackSourceCreated(props: StreamsSourceCreatedProps) {
    this.report(UNIT_EVENT_TYPES.sourceCreated, props);
  }

  public trackSourceCredentialsCopied(props: StreamsSourceCredentialsCopiedProps) {
    this.report(UNIT_EVENT_TYPES.sourceCredentialsCopied, props);
  }

  public trackDestinationCreateStarted(props: StreamsDestinationCreateStartedProps) {
    this.report(UNIT_EVENT_TYPES.destinationCreateStarted, props);
  }

  public trackDestinationCreateCancelled(props: StreamsDestinationCreateCancelledProps) {
    this.report(UNIT_EVENT_TYPES.destinationCreateCancelled, props);
  }

  public trackDestinationCreated(props: StreamsDestinationCreatedProps) {
    this.report(UNIT_EVENT_TYPES.destinationCreated, props);
  }

  public trackCreatedComponents(before: Unit, after: Unit) {
    safeTrack(() => {
      const { sources, destinations } = getCreatedComponents(before, after);
      sources.forEach((source) => this.trackSourceCreated(source));
      destinations.forEach((destination) => this.trackDestinationCreated(destination));
    });
  }

  public trackRoutingNodeAdded(props: StreamsRoutingNodeAddedProps) {
    this.report(UNIT_EVENT_TYPES.routingNodeAdded, props);
  }

  public trackProcessingStepAdded(props: StreamsProcessingStepAddedProps) {
    this.report(UNIT_EVENT_TYPES.processingStepAdded, props);
  }

  public trackConfigSaveAttempted(props: StreamsConfigSaveAttemptedProps) {
    this.report(UNIT_EVENT_TYPES.configSaveAttempted, props);
  }

  public trackConfigSaved(props: StreamsConfigSavedProps) {
    this.report(UNIT_EVENT_TYPES.configSaved, props);
  }

  public trackConfigSaveFailed(props: StreamsConfigSaveFailedProps) {
    this.report(UNIT_EVENT_TYPES.configSaveFailed, props);
  }

  public trackConfigDiscarded(props: StreamsConfigDiscardedProps) {
    this.report(UNIT_EVENT_TYPES.configDiscarded, props);
  }

  public trackMapViewed(props: StreamsMapViewedProps) {
    this.report(UNIT_EVENT_TYPES.mapViewed, props);
  }

  public trackNodeOpened(props: StreamsNodeOpenedProps) {
    this.report(UNIT_EVENT_TYPES.nodeOpened, props);
  }

  public trackDestinationExistingOpened(props: StreamsDestinationExistingOpenedProps) {
    this.report(UNIT_EVENT_TYPES.destinationExistingOpened, props);
  }

  public trackAttachmentCounts(params: StreamsAttachmentCountProps) {
    this.analytics.reportEvent(STREAMS_ATTACHMENT_COUNT_EVENT_TYPE, params);
  }

  public trackAttachmentClick(params: StreamsAttachmentClickEventProps) {
    this.analytics.reportEvent(STREAMS_ATTACHMENT_CLICK_EVENT_TYPE, params);
  }

  public trackAttachmentLinked(params: StreamsAttachmentLinkChangedProps) {
    this.analytics.reportEvent(STREAMS_ATTACHMENT_LINKED_EVENT_TYPE, params);
  }

  public trackAttachmentUnlinked(params: StreamsAttachmentLinkChangedProps) {
    this.analytics.reportEvent(STREAMS_ATTACHMENT_UNLINKED_EVENT_TYPE, params);
  }

  public trackAttachmentFlyoutOpened(params: StreamsAttachmentFlyoutOpenedProps) {
    this.analytics.reportEvent(STREAMS_ATTACHMENT_FLYOUT_OPENED_EVENT_TYPE, params);
  }

  public trackAttachmentFlyoutAction(params: StreamsAttachmentFlyoutActionProps) {
    this.analytics.reportEvent(STREAMS_ATTACHMENT_FLYOUT_ACTION_EVENT_TYPE, params);
  }

  public trackAIGrokSuggestionAccepted(params: StreamsAIGrokSuggestionAcceptedProps) {
    this.analytics.reportEvent(STREAMS_AI_GROK_SUGGESTION_ACCEPTED_EVENT_TYPE, params);
  }

  public trackAIDissectSuggestionAccepted(params: StreamsAIDissectSuggestionAcceptedProps) {
    this.analytics.reportEvent(STREAMS_AI_DISSECT_SUGGESTION_ACCEPTED_EVENT_TYPE, params);
  }

  public trackWiredStreamsStatusChanged(params: WiredStreamsStatusChangedProps) {
    this.analytics.reportEvent(STREAMS_WIRED_STREAMS_STATUS_CHANGED_EVENT_TYPE, params);
  }

  public trackProcessingSaved(params: StreamsProcessingSavedProps) {
    this.analytics.reportEvent(STREAMS_PROCESSING_SAVED_EVENT_TYPE, params);
  }

  public trackRetentionChanged(lifecycle: IngestStreamLifecycle, streamType: string) {
    this.analytics.reportEvent(STREAMS_RETENTION_CHANGED_EVENT_TYPE, {
      lifecycle_type: this.getLifecycleType(lifecycle),
      lifecycle_value: this.getLifecycleValue(lifecycle),
      stream_type: streamType,
    });
  }

  public trackChildStreamCreated(props: StreamsChildStreamCreatedProps) {
    this.analytics.reportEvent(STREAMS_CHILD_STREAM_CREATED_EVENT_TYPE, props);
  }

  public trackSchemaUpdated(props: StreamsSchemaUpdatedProps) {
    this.analytics.reportEvent(STREAMS_SCHEMA_UPDATED_EVENT_TYPE, props);
  }

  public trackFeaturesSaved(params: StreamsFeatureIdentificationSavedProps) {
    this.analytics.reportEvent(STREAMS_FEATURE_IDENTIFICATION_SAVED_EVENT_TYPE, params);
  }

  public trackFeaturesDeleted(params: StreamsFeatureIdentificationDeletedProps) {
    this.analytics.reportEvent(STREAMS_FEATURE_IDENTIFICATION_DELETED_EVENT_TYPE, params);
  }

  public trackTabVisited(params: StreamsTabVisitedProps) {
    this.analytics.reportEvent(STREAMS_TAB_VISITED_EVENT_TYPE, params);
  }

  public startTrackingAIDissectSuggestionLatency(
    params: Pick<StreamsAIDissectSuggestionLatencyProps, 'name' | 'field' | 'connector_id'>
  ) {
    const start = performance.now();
    return (count: number, rates: number[]) => {
      reportPerformanceMetricEvent(this.analytics, {
        eventName: STREAMS_AI_DISSECT_SUGGESTION_LATENCY_EVENT_TYPE,
        duration: performance.now() - start,
        key1: 'suggestion_count',
        value1: count,
        meta: {
          name: params.name,
          field: params.field,
          connector_id: params.connector_id,
          match_rate: rates,
        },
      });
    };
  }

  public startTrackingAIGrokSuggestionLatency(
    params: Pick<StreamsAIGrokSuggestionLatencyProps, 'name' | 'field' | 'connector_id'>
  ) {
    const start = performance.now();
    return (count: number, rates: number[]) => {
      reportPerformanceMetricEvent(this.analytics, {
        eventName: STREAMS_AI_GROK_SUGGESTION_LATENCY_EVENT_TYPE,
        duration: performance.now() - start,
        key1: 'suggestion_count',
        value1: count,
        meta: {
          name: params.name,
          field: params.field,
          connector_id: params.connector_id,
          match_rate: rates,
        },
      });
    };
  }

  public startTrackingSimulationSamplesFetchLatency(
    params: Pick<
      StreamsProcessingSimulationSamplesFetchLatencyProps,
      'stream_name' | 'stream_type' | 'data_source_type'
    >
  ) {
    const start = performance.now();

    return () => {
      reportPerformanceMetricEvent(this.analytics, {
        eventName: STREAMS_PROCESSING_SIMULATION_SAMPLES_FETCH_LATENCY_EVENT_TYPE,
        duration: performance.now() - start,
        meta: {
          stream_name: params.stream_name,
          stream_type: params.stream_type,
          data_source_type: params.data_source_type,
        },
      });
    };
  }

  public startTrackingPartitioningSamplesFetchLatency(
    params: Pick<StreamsPartitioningSamplesFetchLatencyProps, 'stream_name' | 'stream_type'>
  ) {
    const start = performance.now();

    return () => {
      reportPerformanceMetricEvent(this.analytics, {
        eventName: STREAMS_PARTITIONING_SAMPLES_FETCH_LATENCY_EVENT_TYPE,
        duration: performance.now() - start,
        meta: {
          stream_name: params.stream_name,
          stream_type: params.stream_type,
        },
      });
    };
  }

  private getLifecycleType(lifecycle: IngestStreamLifecycle): 'dsl' | 'ilm' | 'inherit' {
    if ('dsl' in lifecycle) {
      return 'dsl';
    }
    if ('ilm' in lifecycle) {
      return 'ilm';
    }
    return 'inherit';
  }

  private getLifecycleValue(lifecycle: IngestStreamLifecycle): string | undefined {
    if ('dsl' in lifecycle) {
      return lifecycle.dsl.data_retention;
    }
    if ('ilm' in lifecycle) {
      return lifecycle.ilm.policy;
    }
    return undefined;
  }
}
