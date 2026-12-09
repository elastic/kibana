/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_TYPE_SOURCES, type ActionType } from '@kbn/actions-types';

// Same values as in @kbn/connector-specs; importing the root entry would bundle every spec.
const TEST_CONNECTOR_SUB_ACTION = '_test';
const ELASTICSEARCH_CONNECTOR_TYPE_ID = '.elasticsearch';
const ELASTICSEARCH_SEARCH_SUB_ACTION = 'search';

export interface InitialSandboxConnector {
  actionTypeId: string;
  authMode: 'shared';
  config?: { selectedActions: string[] };
}

/**
 * The connector the Nightshift add flyouts start from. Nightshift runs autonomously as a service
 * account with no user profile, so `authMode: 'shared'` hides per-user credential options (such as
 * OAuth authorization code). Spec connectors also default to their `_test` sub-action only,
 * because the investigation sandbox uses the connector's credentials rather than its sub-actions.
 * `.elasticsearch` also enables its read-only `search` sub-action so Nightshift can query remote
 * alerts through the Actions API while respecting connector policies.
 */
export const getInitialSandboxConnector = (
  actionType: Pick<ActionType, 'id' | 'source'>
): InitialSandboxConnector => {
  if (actionType.source !== ACTION_TYPE_SOURCES.spec) {
    return { actionTypeId: actionType.id, authMode: 'shared' };
  }
  const selectedActions =
    actionType.id === ELASTICSEARCH_CONNECTOR_TYPE_ID
      ? [TEST_CONNECTOR_SUB_ACTION, ELASTICSEARCH_SEARCH_SUB_ACTION]
      : [TEST_CONNECTOR_SUB_ACTION];
  return {
    actionTypeId: actionType.id,
    authMode: 'shared',
    config: { selectedActions },
  };
};
