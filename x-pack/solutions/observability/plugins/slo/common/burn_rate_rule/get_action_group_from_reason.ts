/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERT_ACTION_ID,
  HIGH_PRIORITY_ACTION_ID,
  LOW_PRIORITY_ACTION_ID,
  MEDIUM_PRIORITY_ACTION_ID,
} from '../constants';

/** Recovers the fired action group from a burn rate alert reason, e.g. `SUPPRESSED - HIGH: …`. */
export const getActionGroupFromReason = (reason: string): string => {
  switch (reason.split(':')[0].split(' - ').at(-1)?.toLowerCase()) {
    case 'critical':
      return ALERT_ACTION_ID;
    case 'high':
      return HIGH_PRIORITY_ACTION_ID;
    case 'medium':
      return MEDIUM_PRIORITY_ACTION_ID;
    default:
      return LOW_PRIORITY_ACTION_ID;
  }
};
