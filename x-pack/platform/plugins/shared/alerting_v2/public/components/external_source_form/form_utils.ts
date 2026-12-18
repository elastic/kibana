/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CreateExternalSourceData, UpdateExternalSourceData } from '@kbn/alerting-v2-schemas';
import type { ExternalSourceListItem } from '../../hooks/use_fetch_external_sources';
import type { ExternalSourceFormState, ExternalSourceFormValues } from './types';

export const DEFAULT_EXTERNAL_SOURCE_FORM_STATE: ExternalSourceFormState = {
  type: null,
  kind: 'alert',
  name: '',
  description: '',
  tags: [],
  routingTags: [],
};

/** Narrows the form state to values with a chosen type, which every request body needs. */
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
}: ExternalSourceFormValues): CreateExternalSourceData['metadata'] => {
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
 * Builds the update request body. The type and kind are left out because they cannot change. A
 * field the form leaves blank is sent as `null`, which clears it. Routing tags are left out for
 * signals, which never have them.
 */
export const toUpdatePayload = (values: ExternalSourceFormValues): UpdateExternalSourceData => {
  const {
    name,
    description = null,
    tags = null,
    routing_tags: routingTags = null,
  } = toMetadata(values);

  return {
    metadata: {
      name,
      description,
      tags,
      ...(values.kind === 'alert' ? { routing_tags: routingTags } : {}),
    },
  };
};
