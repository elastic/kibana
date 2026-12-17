/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailNode } from '@kbn/alertzero-common';
import { getInvestigationInfoLine } from '../summary/investigation_translations';

type InvestigationNode = Extract<TrailNode, { type: 'investigation' }>;

/**
 * What the Investigation recorded as the info line of its card, such as `2 entities, 4 events`;
 * `undefined` when it recorded neither or the record is unavailable. The card content and the layout,
 * which reserves the line, both read it here so they cannot disagree.
 */
export const getInvestigationCardLine = ({
  status,
  details,
}: Pick<InvestigationNode, 'status' | 'details'>): string | undefined => {
  if (status === 'unavailable') return undefined;
  const { entities, activity } = details;

  return getInvestigationInfoLine(
    Array.isArray(entities) ? entities.length : undefined,
    activity?.eventCount
  );
};
