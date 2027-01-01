/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CreateSLOInput, GetSLOResponse } from '@kbn/slo-schema';

/**
 * Returns the definition an SLO has once the proposal is saved to it: the SLO API keeps the stored
 * value of what the proposal leaves out, and reads an empty `groupBy` as left out.
 */
export const mergeWithExistingSlo = (
  definition: CreateSLOInput,
  existingSlo: GetSLOResponse
): CreateSLOInput => ({
  ...definition,
  groupBy: definition.groupBy || existingSlo.groupBy,
  tags: definition.tags ?? existingSlo.tags,
  settings: { ...existingSlo.settings, ...definition.settings },
  artifacts: definition.artifacts ?? existingSlo.artifacts,
});
