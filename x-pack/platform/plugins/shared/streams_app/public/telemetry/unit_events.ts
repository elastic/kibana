/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import { UNIT_EVENT_TYPES } from './unit_constants';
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
} from './unit_schemas';

export const registerUnitEventTypes = (analytics: AnalyticsServiceSetup): void => {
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
