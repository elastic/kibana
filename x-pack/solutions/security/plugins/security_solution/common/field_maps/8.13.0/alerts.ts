/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  field_maps_field_names_ALERT_HOST_CRITICALITY as ALERT_HOST_CRITICALITY,
  field_maps_field_names_ALERT_USER_CRITICALITY as ALERT_USER_CRITICALITY,
  field_maps_field_names_LEGACY_ALERT_HOST_CRITICALITY as LEGACY_ALERT_HOST_CRITICALITY,
  field_maps_field_names_LEGACY_ALERT_USER_CRITICALITY as LEGACY_ALERT_USER_CRITICALITY,
} from '@kbn/security-solution-detection-common';
import { alertsFieldMap840 } from '../8.4.0';

export const alertsFieldMap8130 = {
  ...alertsFieldMap840,
  [LEGACY_ALERT_HOST_CRITICALITY]: {
    type: 'keyword',
    array: false,
    required: false,
  },
  [LEGACY_ALERT_USER_CRITICALITY]: {
    type: 'keyword',
    array: false,
    required: false,
  },
  /**
   * Stores the criticality level for the host, as determined by analysts, in relation to the alert.
   * The Criticality level is copied from the asset criticality index.
   */
  [ALERT_HOST_CRITICALITY]: {
    type: 'keyword',
    array: false,
    required: false,
  },
  /**
   * Stores the criticality level for the user, as determined by analysts, in relation to the alert.
   * The Criticality level is copied from the asset criticality index.
   */
  [ALERT_USER_CRITICALITY]: {
    type: 'keyword',
    array: false,
    required: false,
  },
} as const;

export type AlertsFieldMap8130 = typeof alertsFieldMap8130;
