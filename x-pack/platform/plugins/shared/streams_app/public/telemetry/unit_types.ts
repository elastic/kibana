/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type PageEntryPoint = 'reload' | 'onboarding' | 'link' | 'navigation' | 'in_app';
export type StreamsPageName = 'map' | 'sources' | 'destinations' | 'classic';
export type SourceTelemetryType =
  | 'bulk'
  | 'async_bulk'
  | 'otlp'
  | 'es_otlp'
  | 'prometheus_remote_write'
  | 'es_prometheus_remote_write'
  | 'other';
export type StorageTelemetryType =
  | 'local_elasticsearch'
  | 'remote_elasticsearch'
  | 'external'
  | 'other';
export type WritingMode = 'automatic' | 'fixed';
export type CreateLastStep = 'form' | 'error';
export type NodeTelemetryStatus = 'healthy' | 'warning' | 'error' | 'unknown';

export interface StreamsPageViewedProps {
  page: StreamsPageName;
  entry_point: PageEntryPoint;
  from_app?: string;
}

export interface StreamsNewExperienceCalloutDismissedProps {
  seconds_visible: number;
}

export interface StreamsSourceCreateStartedProps {
  entry_point: 'map' | 'sources_tab';
}

export interface StreamsSourceCreateCancelledProps {
  source_type: SourceTelemetryType;
  last_step: CreateLastStep;
}

export interface StreamsSourceCreatedProps {
  source_type: SourceTelemetryType;
  instances_of_type: number;
}

export interface StreamsSourceCredentialsCopiedProps {
  source_type: SourceTelemetryType;
  field: 'endpoint' | 'key' | 'snippet';
}

export interface StreamsDestinationCreateStartedProps {
  entry_point: 'map' | 'destinations_tab';
}

export interface StreamsDestinationCreateCancelledProps {
  storage_type?: StorageTelemetryType;
  last_step: CreateLastStep;
}

export interface StreamsDestinationCreatedProps {
  storage_type: StorageTelemetryType;
  writing_mode?: WritingMode;
  destinations_of_type: number;
}

export interface StreamsRoutingNodeAddedProps {
  condition_count: number;
  destination_count: number;
}

export interface StreamsProcessingStepAddedProps {
  processor_types: string[];
  processor_count: number;
}

interface StreamsConfigChangeProps {
  surface: 'canvas';
  changed_node_types: string[];
}

export type StreamsConfigReviewOpenedProps = StreamsConfigChangeProps;

export type StreamsConfigSaveAttemptedProps = StreamsConfigChangeProps;

export type StreamsConfigSavedProps = StreamsConfigChangeProps;

export interface StreamsConfigSaveFailedProps {
  /** Blocked before Save, a Save that failed validation, or a Save that failed otherwise. */
  stage: 'review' | 'validate' | 'persist';
  error_codes: string[];
  error_count: number;
  surface: 'canvas';
}

export type StreamsConfigDiscardedProps = StreamsConfigChangeProps;

export interface StreamsMapViewedProps {
  mode: 'read_only' | 'editing';
  source_count: number;
  destination_count: number;
  node_count: number;
  error_node_count: number;
}

export interface StreamsNodeOpenedProps {
  node_type: 'source' | 'destination' | 'routing' | 'processing';
  status: NodeTelemetryStatus;
}

export interface StreamsDestinationExistingOpenedProps {
  target: 'index';
}

export interface StreamsUnitContext {
  unit_id?: string;
  user_role?: 'viewer' | 'editor';
}
