/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EXTERNAL_SOURCE_TYPES,
  externalSourceKindSchema,
  type ExternalSourceResponse,
} from '@kbn/alerting-v2-schemas';
import type { ContentListItem } from '@kbn/content-list';

export interface ExternalSourceListItem {
  id: string;
  name: string;
  type: ExternalSourceResponse['type'];
  kind: ExternalSourceResponse['kind'];
  description?: string;
  tags: string[];
  routingTags: string[];
  connectorId: string;
}

/** Maps an external source from the API to the shape the list and the form use. */
export const toExternalSourceListItem = ({
  id,
  type,
  kind,
  connector_id: connectorId,
  metadata,
}: ExternalSourceResponse): ExternalSourceListItem => ({
  id,
  name: metadata.name,
  type,
  kind,
  description: metadata.description,
  tags: metadata.tags ?? [],
  routingTags: metadata.routing_tags ?? [],
  connectorId,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

/** Whether a value has the shape of {@link ExternalSourceListItem}. */
export const isExternalSourceListItem = (value: unknown): value is ExternalSourceListItem => {
  if (!isRecord(value)) {
    return false;
  }
  const { id, name, type, kind, description, tags, routingTags, connectorId } = value;
  return (
    typeof id === 'string' &&
    typeof name === 'string' &&
    EXTERNAL_SOURCE_TYPES.some((supportedType) => supportedType === type) &&
    externalSourceKindSchema.safeParse(kind).success &&
    (description === undefined || typeof description === 'string') &&
    isStringArray(tags) &&
    isStringArray(routingTags) &&
    typeof connectorId === 'string'
  );
};

export type ExternalSourceContentListItem = ContentListItem<{ source: ExternalSourceListItem }>;

/** The Content List row of an external source: the list item travels on `source`. */
export const toExternalSourceContentListItem = (
  source: ExternalSourceListItem
): ExternalSourceContentListItem => ({
  id: source.id,
  title: source.name,
  description: source.description,
  source,
});

/** Whether a Content List row was built by {@link toExternalSourceContentListItem}. */
export const isExternalSourceContentListItem = (
  item: ContentListItem
): item is ExternalSourceContentListItem => isExternalSourceListItem(item.source);
