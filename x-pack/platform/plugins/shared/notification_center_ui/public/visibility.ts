/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChromeStyle, SolutionId } from '@kbn/core-chrome-browser';
import type { ApplicationStart } from '@kbn/core/public';

/**
 * `notificationCenter.rolloutSegment` names a product. Project navigation ids
 * differ: the Search solution is `es`.
 */
const SOLUTION_BY_SEGMENT: Record<string, SolutionId> = {
  search: 'es',
  es: 'es',
  security: 'security',
  observability: 'oblt',
  oblt: 'oblt',
  vectordb: 'vectordb',
};

export const canShowNotificationCenter = (
  capabilities: ApplicationStart['capabilities']
): boolean => {
  const feature = capabilities.notificationCenter;
  return typeof feature === 'object' && feature !== null && feature.show === true;
};

export const shouldMountNotificationCenter = ({
  uiEnabled,
  rolloutSegment,
  chromeStyle,
  activeSolutionId,
  canShow,
}: {
  uiEnabled: boolean;
  rolloutSegment: string;
  chromeStyle: ChromeStyle;
  activeSolutionId: SolutionId | null;
  canShow: boolean;
}): boolean => {
  if (!uiEnabled || !canShow || chromeStyle !== 'project' || activeSolutionId === null) {
    return false;
  }
  return SOLUTION_BY_SEGMENT[rolloutSegment] === activeSolutionId;
};
