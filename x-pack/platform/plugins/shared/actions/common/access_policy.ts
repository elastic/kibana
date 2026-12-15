/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AccessPolicy } from '@kbn/ols';

/**
 * The object-level access policy of connectors.
 *
 * A connector without an access control list is public: everyone in its space keeps the access
 * their feature privileges give them today. Once object-level security is enabled, an owner can
 * make a connector private, or let everyone run it while only the owner edits it, and can let
 * named people run it. Editing and deleting need `edit`, which only the owner and general access
 * give.
 *
 * Each operation is also capped by the feature privileges it lists. They are the privileges that
 * Actions checks for the same operation, so a grant never gives more than the feature allows.
 * Sub-feature connector types, such as SentinelOne, also need the privileges that their
 * `getKibanaPrivileges` returns to execute. Actions checks those itself, so the permissions API
 * and grant warnings do not account for them.
 */
export const CONNECTOR_ACCESS_POLICY: AccessPolicy = {
  generalAccess: ['none', 'use', 'edit'],
  defaultGeneralAccess: 'edit',
  entryAccess: ['use'],
  operations: {
    view: { access: 'view', privileges: { savedObject: [{ type: 'action', operation: 'get' }] } },
    execute: {
      access: 'use',
      privileges: {
        savedObject: [
          { type: 'action', operation: 'get' },
          { type: 'action_task_params', operation: 'create' },
        ],
      },
    },
    edit: {
      access: 'edit',
      privileges: { savedObject: [{ type: 'action', operation: 'update' }] },
    },
    delete: {
      access: 'edit',
      privileges: { savedObject: [{ type: 'action', operation: 'delete' }] },
    },
  },
};
