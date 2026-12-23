/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { takeUntil, type Observable } from 'rxjs';
import type { FeatureFlagsStart } from '@kbn/core/server';
import { FF_AI_AGENT_ENTITY_ENABLED } from '../../../common';
import {
  FEATURE_FLAGGED_ENTITY_TYPES,
  isFeatureFlaggedEntityType,
  type EntityType,
  type FeatureFlaggedEntityType,
} from '../../../common/domain/definitions/entity_schema';

const FLAG_BY_ENTITY_TYPE: Record<FeatureFlaggedEntityType, string> = {
  ai_agent: FF_AI_AGENT_ENTITY_ENABLED,
};

export type IsEntityTypeEnabled = (type: EntityType) => Promise<boolean>;

/** Without a flag reader, only the generally available types are enabled. */
export const onlyGenerallyAvailableTypesEnabled: IsEntityTypeEnabled = async (type) =>
  !isFeatureFlaggedEntityType(type);

/**
 * Tracks which feature-flagged entity types are enabled. Generally available types always are. Each
 * flagged type follows its LaunchDarkly flag, defaulting to false so self-managed and unreachable
 * deployments never see it, and stays disabled until `watch` has received the flag's value.
 */
export class FeatureFlaggedEntityTypes {
  private readonly enabledTypes = new Set<FeatureFlaggedEntityType>();

  public watch(featureFlags: FeatureFlagsStart, stop$: Observable<void>): void {
    FEATURE_FLAGGED_ENTITY_TYPES.forEach((type) => {
      featureFlags
        .getBooleanValue$(FLAG_BY_ENTITY_TYPE[type], false)
        .pipe(takeUntil(stop$))
        .subscribe((enabled) => {
          if (enabled) {
            this.enabledTypes.add(type);
          } else {
            this.enabledTypes.delete(type);
          }
        });
    });
  }

  public readonly isEnabled: IsEntityTypeEnabled = async (type) =>
    !isFeatureFlaggedEntityType(type) || this.enabledTypes.has(type);
}
