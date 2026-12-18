/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v5 } from 'uuid';
import { legacyObjectId } from '@kbn/object-id-compat';
import { normalizeFeatureSlug, type Feature } from '@kbn/significant-events-schema';

/** Reproduces the stored feature UUID for writes, deletes, exclusions and restores. */
export const computeFeatureUuid = ({
  id,
  source_id: sourceId,
}: Pick<Feature, 'id' | 'source_id'>): string =>
  v5(legacyObjectId([sourceId, normalizeFeatureSlug(id)]), v5.DNS);
