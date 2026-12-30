/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const UNIT_EVENT_TYPES = {
  pageViewed: 'streams-page-viewed',
  newExperienceCalloutDismissed: 'streams-new-experience-callout-dismissed',
  sourceCreateStarted: 'streams-source-create-started',
  sourceCreateCancelled: 'streams-source-create-cancelled',
  sourceCreated: 'streams-source-created',
  sourceCredentialsCopied: 'streams-source-credentials-copied',
  destinationCreateStarted: 'streams-destination-create-started',
  destinationCreateCancelled: 'streams-destination-create-cancelled',
  destinationCreated: 'streams-destination-created',
  routingNodeAdded: 'streams-routing-node-added',
  processingStepAdded: 'streams-processing-step-added',
  configReviewOpened: 'streams-config-review-opened',
  configSaveAttempted: 'streams-config-save-attempted',
  configSaved: 'streams-config-saved',
  configSaveFailed: 'streams-config-save-failed',
  configDiscarded: 'streams-config-discarded',
  mapViewed: 'streams-map-viewed',
  nodeOpened: 'streams-node-opened',
  destinationExistingOpened: 'streams-destination-existing-opened',
} as const;

export const UNIT_CONTEXT_PROVIDER_NAME = 'streams_unit';
