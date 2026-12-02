/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * One instance per deployment, under a stable id: rules and workflows reference it directly, so it
 * must survive restarts and reconnects unchanged.
 */
export const ELASTIC_APPS_SLACK_CONNECTOR_ID = 'elastic-apps-slack';

export const RELAY_APP_CONNECTION_SO_TYPE = 'relay-app-connection';

/**
 * Route privileges of the Slack app. A solution grants them through its own Kibana feature: `read`
 * views the connection, and changing it needs both `manage` and `configure`.
 */
export const SLACK_APP_API_PRIVILEGES = {
  read: 'read_slack_app',
  manage: 'manage_slack_app',
  configure: 'configure_slack_app',
} as const;
