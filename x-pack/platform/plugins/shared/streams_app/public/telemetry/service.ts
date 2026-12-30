/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, type Observable } from 'rxjs';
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
import { streamsUnitContextSchema } from './unit_context_schema';
import { UNIT_CONTEXT_PROVIDER_NAME } from './unit_constants';
import type { StreamsUnitContext } from './unit_types';

const STREAMS_APP_ID = 'streams';
const UNIT_EVENTS_MAX_WAIT_MS = 2000;

export class StreamsTelemetryService {
  private analytics?: AnalyticsServiceSetup;
  private readonly unitContext$ = new BehaviorSubject<StreamsUnitContext>({});
  private previousAppId?: string;
  private unitEventsRegistration?: Promise<void>;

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
    this.analytics.registerContextProvider({
      name: UNIT_CONTEXT_PROVIDER_NAME,
      context$: this.unitContext$,
      schema: streamsUnitContextSchema,
    });
  }

  public start({ currentAppId$ }: { currentAppId$: Observable<string | undefined> }) {
    currentAppId$.subscribe((appId) => {
      if (appId && appId !== STREAMS_APP_ID) this.previousAppId = appId;
    });
  }

  public getClient({
    taggedEntryPoint,
    cloudId,
  }: { taggedEntryPoint?: string; cloudId?: string } = {}) {
    if (!this.analytics) {
      throw new Error('Analytics service is not available.');
    }

    return new StreamsTelemetryClient(this.analytics, {
      unitContext$: this.unitContext$,
      taggedEntryPoint,
      previousAppId: this.previousAppId,
      cloudId,
    });
  }

  /**
   * Registers the unit events once across mounts. Await it before reporting any of them. A failure
   * must not block the app, so the next mount retries.
   */
  public loadUnitEvents(): Promise<void> {
    const { analytics } = this;
    if (!analytics) {
      throw new Error('Analytics service is not available.');
    }

    this.unitEventsRegistration ??= import('./unit_events')
      .then(({ registerUnitEventTypes }) => registerUnitEventTypes(analytics))
      .catch(() => {
        this.unitEventsRegistration = undefined;
      });

    // Telemetry must not delay opening Streams. A slow download finishes in the background.
    let timer: ReturnType<typeof setTimeout>;
    const maxWait = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, UNIT_EVENTS_MAX_WAIT_MS);
    });
    return Promise.race([this.unitEventsRegistration, maxWait]).finally(() => clearTimeout(timer));
  }
}
