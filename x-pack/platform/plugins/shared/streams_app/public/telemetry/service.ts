/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import {
  streamsAIGrokSuggestionAcceptedEventType,
  streamsAIDissectSuggestionAcceptedEventType,
  streamsAttachmentClickEventType,
  streamsAttachmentCountEventType,
  streamsAttachmentLinkedEventType,
  streamsAttachmentUnlinkedEventType,
  streamsAttachmentFlyoutOpenedEventType,
  streamsAttachmentFlyoutActionEventType,
  streamsChildStreamCreatedEventType,
  streamsProcessingSavedEventType,
  streamsRetentionChangedEventType,
  streamsSchemaUpdatedEventType,
  wiredStreamsStatusChangedEventType,
  streamsFeatureIdentificationSavedEventType,
  streamsFeatureIdentificationDeletedEventType,
  streamsTabVisitedEventType,
} from './events';
import { StreamsTelemetryClient } from './client';
import type { UnitMountInfo, UnitTelemetry } from './unit_client';
import type { CreateUnitTelemetryClient } from './unit_events';
import { withUnitTelemetry } from './unit_telemetry_queue';

const STREAMS_APP_ID = 'streams';

export type StreamsAppTelemetryClient = StreamsTelemetryClient & UnitTelemetry;

export class StreamsTelemetryService {
  private analytics?: AnalyticsServiceSetup;
  private previousAppId?: string;
  private unitTelemetry?: Promise<CreateUnitTelemetryClient>;

  constructor() {}

  public setup(analytics: AnalyticsServiceSetup) {
    this.analytics = analytics;
    this.analytics.registerEventType(streamsAttachmentCountEventType);
    this.analytics.registerEventType(streamsAttachmentClickEventType);
    this.analytics.registerEventType(streamsAttachmentLinkedEventType);
    this.analytics.registerEventType(streamsAttachmentUnlinkedEventType);
    this.analytics.registerEventType(streamsAttachmentFlyoutOpenedEventType);
    this.analytics.registerEventType(streamsAttachmentFlyoutActionEventType);
    this.analytics.registerEventType(streamsAIGrokSuggestionAcceptedEventType);
    this.analytics.registerEventType(streamsAIDissectSuggestionAcceptedEventType);
    this.analytics.registerEventType(streamsProcessingSavedEventType);
    this.analytics.registerEventType(streamsRetentionChangedEventType);
    this.analytics.registerEventType(streamsChildStreamCreatedEventType);
    this.analytics.registerEventType(streamsSchemaUpdatedEventType);
    this.analytics.registerEventType(wiredStreamsStatusChangedEventType);
    this.analytics.registerEventType(streamsFeatureIdentificationSavedEventType);
    this.analytics.registerEventType(streamsFeatureIdentificationDeletedEventType);
    this.analytics.registerEventType(streamsTabVisitedEventType);
  }

  public start({ currentAppId$ }: { currentAppId$: Observable<string | undefined> }) {
    currentAppId$.subscribe((appId) => {
      if (appId && appId !== STREAMS_APP_ID) this.previousAppId = appId;
    });
  }

  /** Call it once per mount. It starts loading the unit telemetry and never waits for it. */
  public getClient(
    mountInfo: Pick<UnitMountInfo, 'taggedEntryPoint' | 'cloudId'> = {}
  ): StreamsAppTelemetryClient {
    const { analytics, previousAppId } = this;
    if (!analytics) {
      throw new Error('Analytics service is not available.');
    }

    return withUnitTelemetry(
      new StreamsTelemetryClient(analytics),
      this.loadUnitTelemetry(analytics).then((createClient) =>
        createClient({ ...mountInfo, previousAppId })
      )
    );
  }

  // Registers once across mounts. After a failure the next mount tries again.
  private loadUnitTelemetry(analytics: AnalyticsServiceSetup): Promise<CreateUnitTelemetryClient> {
    this.unitTelemetry ??= import('./unit_events')
      .then(({ registerUnitTelemetry }) => registerUnitTelemetry(analytics))
      .catch((error) => {
        this.unitTelemetry = undefined;
        throw error;
      });
    return this.unitTelemetry;
  }
}
