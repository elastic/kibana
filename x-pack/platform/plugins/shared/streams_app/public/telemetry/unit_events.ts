/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import { UnitTelemetryClient, type UnitMountInfo } from './unit_client';
import { UNIT_CONTEXT_PROVIDER_NAME, UNIT_EVENT_TYPES } from './unit_constants';
import type { StreamsUnitContext } from './unit_types';
import {
  streamsConfigDiscardedSchema,
  streamsConfigReviewOpenedSchema,
  streamsConfigSaveAttemptedSchema,
  streamsConfigSaveFailedSchema,
  streamsConfigSavedSchema,
  streamsDestinationCreateCancelledSchema,
  streamsDestinationCreateStartedSchema,
  streamsDestinationCreatedSchema,
  streamsDestinationExistingOpenedSchema,
  streamsMapViewedSchema,
  streamsNewExperienceCalloutDismissedSchema,
  streamsNodeOpenedSchema,
  streamsPageViewedSchema,
  streamsProcessingStepAddedSchema,
  streamsRoutingNodeAddedSchema,
  streamsSourceCreateCancelledSchema,
  streamsSourceCreateStartedSchema,
  streamsSourceCreatedSchema,
  streamsSourceCredentialsCopiedSchema,
  streamsUnitContextSchema,
} from './unit_schemas';

// Outlives a failed attempt, because analytics rejects an event type that is already registered.
const registeredTypes = new WeakMap<AnalyticsServiceSetup, Set<string>>();

const registerUnitEventTypes = (analytics: AnalyticsServiceSetup): void => {
  const registered = registeredTypes.get(analytics) ?? new Set<string>();
  registeredTypes.set(analytics, registered);
  const registerMissing: AnalyticsServiceSetup['registerEventType'] = (event) => {
    if (registered.has(event.eventType)) return;
    analytics.registerEventType(event);
    registered.add(event.eventType);
  };

  registerMissing({
    eventType: UNIT_EVENT_TYPES.pageViewed,
    schema: streamsPageViewedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.newExperienceCalloutDismissed,
    schema: streamsNewExperienceCalloutDismissedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.sourceCreateStarted,
    schema: streamsSourceCreateStartedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.sourceCreateCancelled,
    schema: streamsSourceCreateCancelledSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.sourceCreated,
    schema: streamsSourceCreatedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.sourceCredentialsCopied,
    schema: streamsSourceCredentialsCopiedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.destinationCreateStarted,
    schema: streamsDestinationCreateStartedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.destinationCreateCancelled,
    schema: streamsDestinationCreateCancelledSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.destinationCreated,
    schema: streamsDestinationCreatedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.routingNodeAdded,
    schema: streamsRoutingNodeAddedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.processingStepAdded,
    schema: streamsProcessingStepAddedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.configReviewOpened,
    schema: streamsConfigReviewOpenedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.configSaveAttempted,
    schema: streamsConfigSaveAttemptedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.configSaved,
    schema: streamsConfigSavedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.configSaveFailed,
    schema: streamsConfigSaveFailedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.configDiscarded,
    schema: streamsConfigDiscardedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.mapViewed,
    schema: streamsMapViewedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.nodeOpened,
    schema: streamsNodeOpenedSchema,
  });
  registerMissing({
    eventType: UNIT_EVENT_TYPES.destinationExistingOpened,
    schema: streamsDestinationExistingOpenedSchema,
  });
};

export type CreateUnitTelemetryClient = (mountInfo: UnitMountInfo) => UnitTelemetryClient;

/** Registers the unit events and their context. Safe to call again after it fails. */
export const registerUnitTelemetry = (
  analytics: AnalyticsServiceSetup
): CreateUnitTelemetryClient => {
  const unitContext$ = new BehaviorSubject<StreamsUnitContext>({});
  registerUnitEventTypes(analytics);
  // Keep this last. Once it succeeds nothing can fail, so a retry never registers it twice.
  analytics.registerContextProvider({
    name: UNIT_CONTEXT_PROVIDER_NAME,
    context$: unitContext$,
    schema: streamsUnitContextSchema,
  });
  return (mountInfo) => new UnitTelemetryClient(analytics, unitContext$, mountInfo);
};
