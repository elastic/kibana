/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Role, User } from '../../../../common/lib/authentication/types';

/**
 * A role in space1 with all of Workflows, so a test user can create and run its own workflow and a
 * step reads the case as that user. The shared workflow roles can run workflows but not create them.
 */
export const workflowsAllRole = (
  name: string,
  casesFeature: string,
  casesPrivilege: 'all' | 'read' = 'all'
): Role => ({
  name,
  privileges: {
    elasticsearch: { indices: [{ names: ['*'], privileges: ['all'] }] },
    kibana: [
      {
        feature: { [casesFeature]: [casesPrivilege], workflowsManagement: ['all'] },
        spaces: ['space1'],
      },
    ],
  },
});

export const toUser = ({ name }: Role): User => ({ username: name, password: name, roles: [name] });
