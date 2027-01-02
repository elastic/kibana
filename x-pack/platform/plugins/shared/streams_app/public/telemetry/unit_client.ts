/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BehaviorSubject } from 'rxjs';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import type {
  StreamsConfigDiscardedProps,
  StreamsConfigReviewOpenedProps,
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
import { hashUnitId } from './hash_unit_id';
import { readNavigationType, resolveEntryPoint } from './entry_point';
import { UNIT_EVENT_TYPES } from './unit_constants';
import { safeTrack } from './safe_track';

export interface UnitMountInfo {
  taggedEntryPoint?: string;
  previousAppId?: string;
  cloudId?: string;
}

/** Reports the unit events of one Streams mount. Loads lazily, see unit_telemetry_queue.ts. */
export class UnitTelemetryClient {
  private hasReportedPageView = false;

  constructor(
    private readonly analytics: AnalyticsServiceSetup,
    private readonly unitContext$: BehaviorSubject<StreamsUnitContext>,
    private readonly mountInfo: UnitMountInfo = {}
  ) {}

  public trackPageViewed({ page }: { page: StreamsPageViewedProps['page'] }) {
    const isFirstView = !this.hasReportedPageView;
    this.hasReportedPageView = true;
    safeTrack(() => {
      const { entry_point: entryPoint, from_app: fromApp } = resolveEntryPoint({
        isFirstView,
        navigationType: readNavigationType(),
        taggedEntryPoint: this.mountInfo.taggedEntryPoint,
        previousAppId: this.mountInfo.previousAppId,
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
        unit_id: hashUnitId(unitId, this.mountInfo.cloudId),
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

  public trackRoutingNodeAdded(props: StreamsRoutingNodeAddedProps) {
    this.report(UNIT_EVENT_TYPES.routingNodeAdded, props);
  }

  public trackProcessingStepAdded(props: StreamsProcessingStepAddedProps) {
    this.report(UNIT_EVENT_TYPES.processingStepAdded, props);
  }

  public trackConfigReviewOpened(props: StreamsConfigReviewOpenedProps) {
    this.report(UNIT_EVENT_TYPES.configReviewOpened, props);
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
}

/** The public methods, for callers that get them through the queue. */
export type UnitTelemetry = Pick<UnitTelemetryClient, keyof UnitTelemetryClient>;
