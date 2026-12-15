/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OBLT_DIGITAL_EXPERIENCE_APP_ID } from '@kbn/deeplinks-observability';

export const DIGITAL_EXPERIENCE_FEATURE_ID = OBLT_DIGITAL_EXPERIENCE_APP_ID;

export const DIGITAL_EXPERIENCE_API_PRIVILEGES = {
  read: 'read_digital_experience',
  manage: 'manage_digital_experience',
  /** Turn the session summaries off and back on; part of `all`, in all spaces only. */
  manageSessions: 'manage_digital_experience_sessions',
  /** Choose the remote clusters the views of a space search; part of `all`. */
  manageRemoteClusters: 'manage_digital_experience_remote_clusters',
} as const;

/** Sub-feature privilege that grants `manageSessions`. */
export const MANAGE_SESSIONS_SUB_FEATURE_PRIVILEGE_ID = 'manage_sessions';

/** Sub-feature privilege that grants `manageRemoteClusters`. */
export const MANAGE_REMOTE_CLUSTERS_SUB_FEATURE_PRIVILEGE_ID = 'manage_remote_clusters';

/** Sub-feature privilege that grants `createShortUrl`, named like Discover's and Dashboard's. */
export const CREATE_SHORT_URL_SUB_FEATURE_PRIVILEGE_ID = 'url_create';

/** APM's API privilege, which the routes also require as the app reads its data through APM. */
export const APM_API_PRIVILEGE = 'apm';

/** Universal Alerting API privileges mirrored from `alerting_v2/common/feature_privileges.ts`. */
export const ALERTING_V2_API_PRIVILEGES = {
  rules: {
    read: 'read_alerting-v2-rules',
    write: 'manage_alerting-v2-rules',
  },
  alerts: {
    read: 'read_alerting-v2-alerts',
  },
} as const;

export const DIGITAL_EXPERIENCE_UI_PRIVILEGES = {
  show: 'show',
  save: 'save',
  manageSessions: 'manageSessions',
  manageRemoteClusters: 'manageRemoteClusters',
  createShortUrl: 'createShortUrl',
} as const;
