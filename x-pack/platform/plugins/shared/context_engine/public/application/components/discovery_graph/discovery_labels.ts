/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { DiscoveryGroupId } from './discovery_types';

export const truncateLabel = (label: string, maxChars: number): string => {
  if (maxChars < 1) {
    return '';
  }
  if (label.length <= maxChars) {
    return label;
  }
  if (maxChars === 1) {
    return '…';
  }
  return `${label.slice(0, maxChars - 1)}…`;
};

export const getGroupLabel = (group: DiscoveryGroupId): string => {
  if (group === 'fact') {
    return i18n.translate('xpack.contextEngine.discoveryGraph.factsGroupLabel', {
      defaultMessage: 'Facts',
    });
  }
  return i18n.translate('xpack.contextEngine.discoveryGraph.entitiesGroupLabel', {
    defaultMessage: 'Entities',
  });
};
