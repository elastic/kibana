/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { CreateExternalSourceData, UpdateExternalSourceData } from '@kbn/alerting-v2-schemas';
import type { ExternalSourceListItem } from '../../hooks/use_fetch_external_sources';
import type { ExternalSourceFormState, ExternalSourceFormValues } from './types';

/**
 * The form fields a metadata payload is built from, plus the kind that decides whether routing
 * tags are sent.
 */
type MetadataFields = Omit<ExternalSourceFormState, 'type'>;

type UpdateMetadata = NonNullable<UpdateExternalSourceData['metadata']>;

export const DEFAULT_EXTERNAL_SOURCE_FORM_STATE: ExternalSourceFormState = {
  type: null,
  kind: 'alert',
  name: '',
  description: '',
  tags: [],
  routingTags: [],
};

/** Narrows the form state to values with a chosen type, which the create request body needs. */
export const hasSourceType = (
  values: ExternalSourceFormState
): values is ExternalSourceFormValues => values.type !== null;

/** The form state of an existing external source, for editing it. */
export const toFormState = ({
  type,
  kind,
  name,
  description,
  tags,
  routingTags,
}: ExternalSourceListItem): ExternalSourceFormState => ({
  type,
  kind,
  name,
  description: description ?? '',
  tags,
  routingTags,
});

/**
 * Builds the metadata the form describes. A blank description and empty tag lists are left out
 * because the API rejects them, and routing tags are kept only for alerts, the only kind the API
 * accepts them for.
 */
const toMetadata = ({
  kind,
  name,
  description,
  tags,
  routingTags,
}: MetadataFields): CreateExternalSourceData['metadata'] => {
  const trimmedDescription = description.trim();

  return {
    name: name.trim(),
    ...(trimmedDescription.length > 0 ? { description: trimmedDescription } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(kind === 'alert' && routingTags.length > 0 ? { routing_tags: routingTags } : {}),
  };
};

/** Builds the create request body. The `id` is left out so the server generates one. */
export const toCreatePayload = (values: ExternalSourceFormValues): CreateExternalSourceData => ({
  type: values.type,
  kind: values.kind,
  metadata: toMetadata(values),
});

/**
 * The metadata as a PATCH sends it: a field left blank is `null`, which clears it, and routing
 * tags are left out for signals, which never have them.
 */
const toUpdateMetadata = (fields: MetadataFields): UpdateMetadata => {
  const {
    name,
    description = null,
    tags = null,
    routing_tags: routingTags = null,
  } = toMetadata(fields);

  return {
    name,
    description,
    tags,
    ...(fields.kind === 'alert' ? { routing_tags: routingTags } : {}),
  };
};

/**
 * Builds the update request body from the metadata fields that differ from `initial`, so fields
 * the user did not change keep the values stored on the server. The type and kind are left out
 * because they cannot change. Returns `undefined` when no field changed.
 */
export const toUpdatePayload = (
  values: MetadataFields,
  initial: MetadataFields
): UpdateExternalSourceData | undefined => {
  const next = toUpdateMetadata(values);
  const previous = toUpdateMetadata(initial);
  const metadata: UpdateMetadata = {
    ...(isEqual(next.name, previous.name) ? {} : { name: next.name }),
    ...(isEqual(next.description, previous.description) ? {} : { description: next.description }),
    ...(isEqual(next.tags, previous.tags) ? {} : { tags: next.tags }),
    ...(isEqual(next.routing_tags, previous.routing_tags)
      ? {}
      : { routing_tags: next.routing_tags }),
  };

  return Object.keys(metadata).length > 0 ? { metadata } : undefined;
};
