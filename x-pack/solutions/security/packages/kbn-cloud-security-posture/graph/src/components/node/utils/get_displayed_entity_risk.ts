/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityNodeViewModel } from '../../types';
import { showStackedShape } from '../../utils';
import { isOriginCardEntity } from './is_origin_card_entity';

export type DisplayedEntityRiskNode = Pick<
  EntityNodeViewModel,
  'interactive' | 'count' | 'riskScore' | 'documentsData' | 'isOrigin'
>;

export interface DisplayedEntityRisk {
  score: number;
  change?: number;
  /** When the score the change is measured from was written. */
  changeSince?: string;
}

/**
 * The risk an entity card's risk score section renders, or undefined when the card has no such
 * section. Only interactive, single (not grouped) nodes of the origin entity or of an origin
 * event's actor have it; actors carry no `isOrigin`, but the server sends the risk level or change
 * only for them and the origin (see `isOriginCardEntity`). The card and the layout share this so
 * the reserved size matches the section.
 */
export const getDisplayedEntityRisk = ({
  interactive,
  count,
  riskScore,
  documentsData,
  isOrigin,
}: DisplayedEntityRiskNode): DisplayedEntityRisk | undefined => {
  const score = riskScore?.max;
  const entity = documentsData?.[0]?.entity;
  if (
    !interactive ||
    !isOriginCardEntity({ isOrigin, documentsData }) ||
    showStackedShape(count) ||
    score == null
  ) {
    return undefined;
  }
  const change = entity?.riskScoreChange ?? undefined;
  return {
    score,
    change,
    changeSince: change != null ? (entity?.riskScoreChangeSince ?? undefined) : undefined,
  };
};
