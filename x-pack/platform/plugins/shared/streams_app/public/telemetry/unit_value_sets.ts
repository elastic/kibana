/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DASHBOARD_APP_ID, DISCOVER_APP_ID, VISUALIZE_APP_ID } from '@kbn/deeplinks-analytics';
import {
  AI_ASSISTANT_APP_ID,
  APM_APP_ID,
  INGEST_HUB_APP_ID,
  LOGS_APP_ID,
  OBSERVABILITY_LOGS_EXPLORER_APP_ID,
  OBSERVABILITY_ONBOARDING_APP_ID,
  OBSERVABILITY_OVERVIEW_APP_ID,
  ONBOARDING_APP_ID,
} from '@kbn/deeplinks-observability';
import { SECURITY_APP_ID } from '@kbn/deeplinks-security';
import type { UnitChange } from '../services/unit_changes';
import type {
  DestinationStorageKind,
  DestinationType,
} from '../components/streams_layout/destinations/types';
import type { SourceTelemetryType, StorageTelemetryType } from './unit_types';

const SOURCE_TYPES = [
  'bulk',
  'async_bulk',
  'otlp',
  'es_otlp',
  'prometheus_remote_write',
  'es_prometheus_remote_write',
] as const;

const PROCESSOR_TYPES = [
  'add_fields',
  'delete_fields',
  'filter',
  'move_fields',
  'rename_fields',
  'set',
  'transform',
] as const;

const FROM_APPS = [
  DISCOVER_APP_ID,
  DASHBOARD_APP_ID,
  VISUALIZE_APP_ID,
  'maps',
  'canvas',
  'home',
  'management',
  'dev_tools',
  'integrations',
  'fleet',
  ONBOARDING_APP_ID,
  INGEST_HUB_APP_ID,
  OBSERVABILITY_ONBOARDING_APP_ID,
  OBSERVABILITY_OVERVIEW_APP_ID,
  OBSERVABILITY_LOGS_EXPLORER_APP_ID,
  AI_ASSISTANT_APP_ID,
  LOGS_APP_ID,
  'metrics',
  APM_APP_ID,
  'slo',
  'ml',
  SECURITY_APP_ID,
  'agent_builder',
  'workflows',
] as const;

// Restrict telemetry to diagnostic codes already public in Kibana.
const SERVER_DIAGNOSTIC_CODES = [
  'invalid_ottl',
  'unused_field',
  'unknown_reference',
  'E012_TELEMETRY_SCOPE_MISMATCH',
  'E028_INVALID_CONFIG_TYPE',
  'E034_SCHEMA_VIOLATION',
  'E040_ROUTE_NO_SHARED_SIGNAL',
] as const;

export const toKnown = <T extends string>(value: string, known: readonly T[]): T | 'other' =>
  known.includes(value as T) ? (value as T) : 'other';

const uniqueSorted = (values: readonly string[]): string[] => [...new Set(values)].sort();

export const toFromApp = (appId: string): string => toKnown(appId, FROM_APPS);

export const toSourceType = (type: string): SourceTelemetryType => toKnown(type, SOURCE_TYPES);

// A new destination type fails to compile here instead of silently mapping to other.
const STORAGE_TYPES: Readonly<Record<DestinationType, StorageTelemetryType>> = {
  elasticsearch: 'local_elasticsearch',
  remote_elasticsearch: 'remote_elasticsearch',
  s3: 'external',
};

// The create modal's form values differ from the persisted destination types.
const FORM_STORAGE_TYPES: Readonly<Record<DestinationStorageKind, StorageTelemetryType>> = {
  local_elasticsearch: 'local_elasticsearch',
  remote_elasticsearch: 'remote_elasticsearch',
  external_storage: 'external',
};

const toStorageTelemetryType = (
  types: Readonly<Record<string, StorageTelemetryType>>,
  value: string
): StorageTelemetryType => (Object.hasOwn(types, value) ? types[value] : 'other');

export const toStorageType = (type: string): StorageTelemetryType =>
  toStorageTelemetryType(STORAGE_TYPES, type);

export const toFormStorageType = (storageKind: string): StorageTelemetryType =>
  toStorageTelemetryType(FORM_STORAGE_TYPES, storageKind);

export const toProcessorTypes = (types: readonly string[]): string[] =>
  uniqueSorted(types.map((type) => toKnown(type, PROCESSOR_TYPES)));

export const toDiagnosticCode = (code: string): string => toKnown(code, SERVER_DIAGNOSTIC_CODES);

export const toDiagnosticCodes = (codes: readonly string[]): string[] =>
  uniqueSorted(codes.map(toDiagnosticCode));

export const toClientProblemCodes = (problems: readonly { code: string }[]): string[] =>
  uniqueSorted(problems.map(({ code }) => code));

export const toChangedNodeTypes = (changes: readonly UnitChange[]): string[] =>
  uniqueSorted(changes.map(({ kind }) => kind));
