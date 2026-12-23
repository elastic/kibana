/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FindExternalSourcesSortField,
  ExternalSourceData,
  ExternalSourceResponse,
  ExternalSourceType,
} from '@kbn/alerting-v2-schemas';
import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import { ACTION_SAVED_OBJECT_TYPE } from '@kbn/actions-plugin/server';
import type { SavedObjectReference } from '@kbn/core/server';
import {
  EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NAME,
  type ExternalSourceSavedObjectAttributes,
} from '../../saved_objects';
import type { ExternalSourceSavedObjectSortField } from '../services/external_source_saved_object_service/types';
import type { Actor } from '../services/user_service/user_service';

/** Builds the saved object references of an external source: one reference to its connector. */
export const buildExternalSourceReferences = (connectorId: string): SavedObjectReference[] => [
  {
    name: EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NAME,
    type: ACTION_SAVED_OBJECT_TYPE,
    id: connectorId,
  },
];

/** Returns the connector id held by an external source's `connector` reference, if it has one. */
export const getConnectorIdFromReferences = (
  references: SavedObjectReference[]
): string | undefined =>
  references.find(
    ({ name, type }) =>
      name === EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NAME && type === ACTION_SAVED_OBJECT_TYPE
  )?.id;

const toStoredMetadata = (
  metadata: ExternalSourceData['metadata']
): ExternalSourceSavedObjectAttributes['metadata'] => ({
  name: metadata.name,
  ...(metadata.description !== undefined ? { description: metadata.description } : {}),
  ...(metadata.tags !== undefined ? { tags: metadata.tags } : {}),
  ...(metadata.routing_tags !== undefined ? { routing_tags: metadata.routing_tags } : {}),
});

export const buildCreateExternalSourceAttributes = ({
  data,
  connectorId,
  actor,
  now,
}: {
  data: ExternalSourceData;
  connectorId: string;
  actor: Actor | null;
  now: string;
}): ExternalSourceSavedObjectAttributes => ({
  type: data.type,
  kind: data.kind,
  enabled: data.enabled ?? true,
  metadata: toStoredMetadata(data.metadata),
  connector_id: connectorId,
  version: 1,
  createdBy: actor,
  updatedBy: actor,
  createdAt: now,
  updatedAt: now,
});

export const buildUpdateExternalSourceAttributes = ({
  existing,
  data,
  connectorId,
  actor,
  now,
}: {
  existing: ExternalSourceSavedObjectAttributes;
  data: ExternalSourceData;
  connectorId: string;
  actor: Actor | null;
  now: string;
}): ExternalSourceSavedObjectAttributes => ({
  type: existing.type,
  kind: existing.kind,
  // The enabled state is kept unless the write sets it.
  enabled: data.enabled ?? existing.enabled,
  metadata: toStoredMetadata(data.metadata),
  connector_id: connectorId,
  version: existing.version + 1,
  createdBy: existing.createdBy,
  updatedBy: actor,
  createdAt: existing.createdAt,
  updatedAt: now,
});

/**
 * The stored fields a PATCH merges into, in the shape of `ExternalSourceData`. `type` is the stored
 * string: the merged result is re-validated against `externalSourceDataSchema` before it is
 * written.
 */
export const toExternalSourceData = (
  attributes: ExternalSourceSavedObjectAttributes
): Omit<ExternalSourceData, 'type'> & { type: string } => ({
  type: attributes.type,
  kind: attributes.kind,
  enabled: attributes.enabled,
  metadata: toStoredMetadata(attributes.metadata),
});

/**
 * Whether this Kibana supports a stored `type`. The stored attribute is an open string, so a source
 * written by a newer Kibana can hold a type this one does not know.
 */
export const isExternalSourceType = (type: string): type is ExternalSourceType =>
  EXTERNAL_SOURCE_TYPES.some((supportedType) => supportedType === type);

export const transformExternalSourceToApiResponse = ({
  id,
  type,
  attributes,
  connectorId,
}: {
  id: string;
  type: ExternalSourceType;
  attributes: ExternalSourceSavedObjectAttributes;
  connectorId: string;
}): ExternalSourceResponse => ({
  id,
  type,
  kind: attributes.kind,
  enabled: attributes.enabled,
  metadata: toStoredMetadata(attributes.metadata),
  connector_id: connectorId,
  version: attributes.version,
  created_by: attributes.createdBy,
  created_at: attributes.createdAt,
  updated_by: attributes.updatedBy,
  updated_at: attributes.updatedAt,
});

const SORT_FIELDS: Record<FindExternalSourcesSortField, ExternalSourceSavedObjectSortField> = {
  name: 'metadata.name.keyword',
  kind: 'kind',
  type: 'type',
};

export const mapExternalSourceSortField = (
  sortField?: FindExternalSourcesSortField
): ExternalSourceSavedObjectSortField | undefined =>
  sortField ? SORT_FIELDS[sortField] : undefined;
