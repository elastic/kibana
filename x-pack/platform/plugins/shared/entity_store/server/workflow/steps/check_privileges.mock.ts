/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEntitiesAlias, getLatestEntityIndexPattern, ENTITY_LATEST } from '../../../common';

/** The security plugin's answer to the privileges the Entity Store steps check, all granted or all denied. */
export const buildCheckPrivilegesResponse = (authorized: boolean, spaceId = 'default') => {
  const entitiesAlias = getEntitiesAlias(ENTITY_LATEST, spaceId);
  const latestIndexPattern = getLatestEntityIndexPattern(spaceId);
  return {
    hasAllRequested: authorized,
    privileges: {
      elasticsearch: {
        cluster: [],
        index: {
          [entitiesAlias]: [
            { privilege: 'read', authorized },
            { privilege: 'write', authorized },
          ],
          [latestIndexPattern]: [
            { privilege: 'read', authorized },
            { privilege: 'write', authorized },
          ],
        },
      },
      kibana: [
        { privilege: 'api:securitySolution', authorized },
        { privilege: 'api:securitySolution-entity-analytics', authorized },
      ],
    },
  };
};
