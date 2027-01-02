/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RiskLevel } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import type { EntityNodeViewModel } from '../../types';
import { showStackedShape } from '../../utils';
import { isOriginCardEntity } from './is_origin_card_entity';

export type EntityTypeBadgeValue = 'host' | 'user' | 'service';

export type EntitySourceBadgeValue =
  | { kind: 'resolved'; count: number }
  | { kind: 'entityStore' }
  | { kind: 'observed' };

export interface DisplayedEntityBadges {
  entityType?: EntityTypeBadgeValue;
  source: EntitySourceBadgeValue;
  riskLevel?: RiskLevel;
}

export type DisplayedEntityBadgesNode = Pick<
  EntityNodeViewModel,
  'interactive' | 'count' | 'documentsData' | 'isOrigin'
>;

/**
 * The badges an entity card's header badge row renders (entity type, source, risk level), or
 * undefined when the card has no such row. Only interactive, single (not grouped) origin cards
 * have it. Absent values are omitted, never shown as a placeholder. The card and the layout share
 * this so the reserved height matches the row.
 */
export const getDisplayedEntityBadges = (
  node: DisplayedEntityBadgesNode
): DisplayedEntityBadges | undefined => {
  const { interactive, count, documentsData } = node;
  if (!interactive || showStackedShape(count) || !isOriginCardEntity(node)) {
    return undefined;
  }
  const entity = documentsData?.[0]?.entity;
  const engineType = entity?.engine_type;
  const entityType =
    engineType === 'host' || engineType === 'user' || engineType === 'service'
      ? engineType
      : undefined;
  const inStore = entity?.availableInEntityStore === true;
  const resolvedFromCount = entity?.resolvedFromCount;
  const riskLevel = inStore ? entity?.riskLevel : undefined;

  let source: EntitySourceBadgeValue = { kind: 'observed' };
  if (resolvedFromCount != null) {
    source = { kind: 'resolved', count: resolvedFromCount };
  } else if (inStore) {
    source = { kind: 'entityStore' };
  }

  return {
    ...(entityType && { entityType }),
    source,
    ...(riskLevel && { riskLevel }),
  };
};
