/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@elastic/ebt';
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

const keyword = (description: string) => ({
  type: 'keyword' as const,
  _meta: { description },
});

const optionalKeyword = (description: string) => ({
  type: 'keyword' as const,
  _meta: { description, optional: true as const },
});

const long = (description: string) => ({
  type: 'long' as const,
  _meta: { description },
});

const keywordArray = (description: string, itemDescription: string) => ({
  type: 'array' as const,
  items: keyword(itemDescription),
  _meta: { description },
});

const SOURCE_TYPE_DESCRIPTION =
  'The source type: bulk, async_bulk, otlp, es_otlp, prometheus_remote_write, es_prometheus_remote_write or other';
const STORAGE_TYPE_DESCRIPTION =
  'The destination storage type: local_elasticsearch, remote_elasticsearch, external or other';
const CHANGED_NODE_TYPES_DESCRIPTION =
  'The kinds of node that changed: source, destination, connection, routing, processing or other';
const CHANGED_NODE_TYPE_ITEM_DESCRIPTION =
  'A kind of node that changed: source, destination, connection, routing, processing or other';

export const streamsPageViewedSchema: RootSchema<StreamsPageViewedProps> = {
  page: keyword('The Streams page that was shown: map, sources, destinations or classic'),
  entry_point: keyword(
    'How the user got to Streams: reload, onboarding, link, navigation or in_app'
  ),
  from_app: optionalKeyword(
    'The app the user came from, only with the navigation entry point. An allowlisted app ID or other'
  ),
};

export const streamsNewExperienceCalloutDismissedSchema: RootSchema<StreamsNewExperienceCalloutDismissedProps> =
  {
    seconds_visible: long('The whole seconds the callout was visible before it was dismissed'),
  };

export const streamsSourceCreateStartedSchema: RootSchema<StreamsSourceCreateStartedProps> = {
  entry_point: keyword('Where the create source modal was opened: map or sources_tab'),
};

export const streamsSourceCreateCancelledSchema: RootSchema<StreamsSourceCreateCancelledProps> = {
  source_type: keyword(SOURCE_TYPE_DESCRIPTION),
  last_step: keyword('The last step the user reached before closing the modal: form or error'),
};

export const streamsSourceCreatedSchema: RootSchema<StreamsSourceCreatedProps> = {
  source_type: keyword(SOURCE_TYPE_DESCRIPTION),
  instances_of_type: long(
    'The number of sources of this type in the saved unit, the new source included'
  ),
};

export const streamsSourceCredentialsCopiedSchema: RootSchema<StreamsSourceCredentialsCopiedProps> =
  {
    source_type: keyword(SOURCE_TYPE_DESCRIPTION),
    field: keyword('What was copied: endpoint, key or snippet'),
  };

export const streamsDestinationCreateStartedSchema: RootSchema<StreamsDestinationCreateStartedProps> =
  {
    entry_point: keyword('Where the create destination modal was opened: map or destinations_tab'),
  };

export const streamsDestinationCreateCancelledSchema: RootSchema<StreamsDestinationCreateCancelledProps> =
  {
    storage_type: optionalKeyword(STORAGE_TYPE_DESCRIPTION),
    last_step: keyword('The last step the user reached before closing the modal: form or error'),
  };

export const streamsDestinationCreatedSchema: RootSchema<StreamsDestinationCreatedProps> = {
  storage_type: keyword(STORAGE_TYPE_DESCRIPTION),
  writing_mode: optionalKeyword(
    'The writing mode of the destination: automatic or fixed. Absent for external storage'
  ),
  destinations_of_type: long(
    'The number of destinations of this storage type in the saved unit, the new one included'
  ),
};

export const streamsRoutingNodeAddedSchema: RootSchema<StreamsRoutingNodeAddedProps> = {
  condition_count: long('The number of routing rules that have a condition'),
  destination_count: long('The number of distinct destinations the routing rules send to'),
};

export const streamsProcessingStepAddedSchema: RootSchema<StreamsProcessingStepAddedProps> = {
  processor_types: keywordArray(
    'The unique sorted types of the added processors. A known catalogue type or other',
    'A processor type: add_fields, delete_fields, filter, move_fields, rename_fields, set, transform or other'
  ),
  processor_count: long('The number of processors in the applied draft'),
};

const configChangeSchema = (action: 'review' | 'save' | 'discard') => ({
  surface: keyword(`The surface the ${action} came from: canvas`),
  changed_node_types: keywordArray(
    CHANGED_NODE_TYPES_DESCRIPTION,
    CHANGED_NODE_TYPE_ITEM_DESCRIPTION
  ),
});

export const streamsConfigReviewOpenedSchema: RootSchema<StreamsConfigReviewOpenedProps> =
  configChangeSchema('review');

export const streamsConfigSaveAttemptedSchema: RootSchema<StreamsConfigSaveAttemptedProps> =
  configChangeSchema('save');

export const streamsConfigSavedSchema: RootSchema<StreamsConfigSavedProps> =
  configChangeSchema('save');

export const streamsConfigSaveFailedSchema: RootSchema<StreamsConfigSaveFailedProps> = {
  stage: keyword(
    'The stage that failed: review (blocked before Save), validate (a Save failed validation) or persist (a Save failed for another reason)'
  ),
  error_codes: keywordArray(
    'The unique sorted error codes. Client problem codes, allowlisted server diagnostic codes, request_failed, no_response or other',
    'An error code from the client checks, an allowlisted server diagnostic, request_failed, no_response or other'
  ),
  error_count: long('The number of errors behind the failure'),
  surface: keyword('The surface the save came from: canvas'),
};

export const streamsConfigDiscardedSchema: RootSchema<StreamsConfigDiscardedProps> =
  configChangeSchema('discard');

export const streamsMapViewedSchema: RootSchema<StreamsMapViewedProps> = {
  mode: keyword('The Map mode: read_only or editing'),
  source_count: long('The number of sources in the unit'),
  destination_count: long('The number of destinations in the unit'),
  node_count: long('The number of nodes the Map renders'),
  error_node_count: long('The number of source and destination nodes whose status is error'),
};

export const streamsNodeOpenedSchema: RootSchema<StreamsNodeOpenedProps> = {
  node_type: keyword('The node type: source, destination, routing or processing'),
  status: keyword('The node status: healthy, warning, error or unknown'),
};

export const streamsDestinationExistingOpenedSchema: RootSchema<StreamsDestinationExistingOpenedProps> =
  {
    target: keyword('What was opened from the destination index list: index'),
  };

export const streamsUnitContextSchema: RootSchema<StreamsUnitContext> = {
  unit_id: {
    type: 'keyword',
    _meta: {
      description: 'A SHA-256 hash of the unit ID. The recipe is in hash_unit_id.ts',
      optional: true,
    },
  },
  user_role: {
    type: 'keyword',
    _meta: { description: 'The role of the user in Streams: viewer or editor', optional: true },
  },
};
