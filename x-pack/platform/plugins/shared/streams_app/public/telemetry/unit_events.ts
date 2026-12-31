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

const registerUnitEventTypes = (analytics: AnalyticsServiceSetup): void => {
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.pageViewed,
    schema: streamsPageViewedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.newExperienceCalloutDismissed,
    schema: streamsNewExperienceCalloutDismissedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.sourceCreateStarted,
    schema: streamsSourceCreateStartedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.sourceCreateCancelled,
    schema: streamsSourceCreateCancelledSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.sourceCreated,
    schema: streamsSourceCreatedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.sourceCredentialsCopied,
    schema: streamsSourceCredentialsCopiedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.destinationCreateStarted,
    schema: streamsDestinationCreateStartedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.destinationCreateCancelled,
    schema: streamsDestinationCreateCancelledSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.destinationCreated,
    schema: streamsDestinationCreatedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.routingNodeAdded,
    schema: streamsRoutingNodeAddedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.processingStepAdded,
    schema: streamsProcessingStepAddedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.configReviewOpened,
    schema: streamsConfigReviewOpenedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.configSaveAttempted,
    schema: streamsConfigSaveAttemptedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.configSaved,
    schema: streamsConfigSavedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.configSaveFailed,
    schema: streamsConfigSaveFailedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.configDiscarded,
    schema: streamsConfigDiscardedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.mapViewed,
    schema: streamsMapViewedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.nodeOpened,
    schema: streamsNodeOpenedSchema,
  });
  analytics.registerEventType({
    eventType: UNIT_EVENT_TYPES.destinationExistingOpened,
    schema: streamsDestinationExistingOpenedSchema,
  });
};

export type CreateUnitTelemetryClient = (mountInfo: UnitMountInfo) => UnitTelemetryClient;

/** Registers the unit events and their context. Analytics rejects a second registration. */
export const registerUnitTelemetry = (
  analytics: AnalyticsServiceSetup
): CreateUnitTelemetryClient => {
  const unitContext$ = new BehaviorSubject<StreamsUnitContext>({});
  registerUnitEventTypes(analytics);
  analytics.registerContextProvider({
    name: UNIT_CONTEXT_PROVIDER_NAME,
    context$: unitContext$,
    schema: streamsUnitContextSchema,
  });
  return (mountInfo) => new UnitTelemetryClient(analytics, unitContext$, mountInfo);
};
