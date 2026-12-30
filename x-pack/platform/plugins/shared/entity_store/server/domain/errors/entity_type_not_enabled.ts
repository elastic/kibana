/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityType } from '../../../common/domain/definitions/entity_schema';

/** Thrown when an install names an entity type whose feature flag is off. */
export class EntityTypeNotEnabledError extends Error {
  constructor(public readonly entityTypes: EntityType[]) {
    super(`Entity type(s) not enabled in this deployment: ${entityTypes.join(', ')}`);
    this.name = 'EntityTypeNotEnabledError';
  }
}
