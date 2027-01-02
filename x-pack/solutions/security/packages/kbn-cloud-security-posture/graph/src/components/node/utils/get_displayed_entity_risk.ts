/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RiskLevel } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import type { EntityNodeViewModel } from '../../types';
import { showStackedShape } from '../../utils';
import { getRiskLevel } from './risk_score';

export type DisplayedEntityRiskNode = Pick<
  EntityNodeViewModel,
  'interactive' | 'count' | 'riskScore' | 'documentsData' | 'isOrigin'
>;

export interface DisplayedEntityRisk {
  score: number;
  level: RiskLevel;
  change?: number;
  /** When the score the change is measured from was written. */
  changeSince?: string;
}

/**
 * The risk an entity card's risk score section renders, or undefined when the card has no such
 * section. Only interactive, single (not grouped) nodes of the origin entity or of an origin
 * event's actor have it; actors carry no `isOrigin`, but the server sends the risk level or change
 * only for them and the origin. The card and the layout share this so the reserved size matches
 * the section.
 */
export const getDisplayedEntityRisk = ({
  interactive,
  count,
  riskScore,
  documentsData,
  isOrigin = false,
}: DisplayedEntityRiskNode): DisplayedEntityRisk | undefined => {
  const score = riskScore?.max;
  const entity = documentsData?.[0]?.entity;
  const hasRiskDetails = entity?.riskLevel != null || entity?.riskScoreChange != null;
  if (!interactive || !(isOrigin || hasRiskDetails) || showStackedShape(count) || score == null) {
    return undefined;
  }
  const change = entity?.riskScoreChange ?? undefined;
  return {
    score,
    level: entity?.riskLevel ?? getRiskLevel(score),
    change,
    changeSince: change != null ? (entity?.riskScoreChangeSince ?? undefined) : undefined,
  };
};
