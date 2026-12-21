/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CreateExternalSourceData } from '@kbn/alerting-v2-schemas';
import type { ExternalSourceFormState, ExternalSourceFormValues } from './types';

export const DEFAULT_EXTERNAL_SOURCE_FORM_STATE: ExternalSourceFormState = {
  type: null,
  kind: 'alert',
  name: '',
  description: '',
  tags: [],
  routingTags: [],
};

/** Narrows the form state to the values a create request needs, which requires a chosen type. */
export const hasSourceType = (
  values: ExternalSourceFormState
): values is ExternalSourceFormValues => values.type !== null;

/**
 * Builds the create request body. A blank description and empty tag lists are omitted because the
 * API rejects them, and routing tags are sent only for alerts, the only kind the API accepts them
 * for. The `id` is left out so the server generates one.
 */
export const toCreatePayload = ({
  type,
  kind,
  name,
  description,
  tags,
  routingTags,
}: ExternalSourceFormValues): CreateExternalSourceData => {
  const trimmedDescription = description.trim();

  return {
    type,
    kind,
    metadata: {
      name: name.trim(),
      ...(trimmedDescription.length > 0 ? { description: trimmedDescription } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(kind === 'alert' && routingTags.length > 0 ? { routing_tags: routingTags } : {}),
    },
  };
};
