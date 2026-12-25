/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-security';

/** Prefix of the per-space source index the rule exceptions specs create. */
export const RULE_EXCEPTIONS_INDEX_PREFIX = 'scout-rule-exceptions';

export const getRuleExceptionsRole = (
  spaceId: string,
  { closeAlerts = false }: { closeAlerts?: boolean } = {}
): KibanaRole => ({
  elasticsearch: {
    cluster: [],
    indices: [
      {
        names: [`${RULE_EXCEPTIONS_INDEX_PREFIX}*`],
        privileges: ['read'],
      },
      {
        names: [
          `.alerts-security.alerts-${spaceId}`,
          `.internal.alerts-security.alerts-${spaceId}*`,
        ],
        privileges: closeAlerts
          ? ['read', 'view_index_metadata', 'write', 'maintenance']
          : ['create_doc'],
      },
    ],
  },
  kibana: [
    {
      base: [],
      feature: {
        securitySolutionRulesV4: ['minimal_read', 'security_solution_exceptions_all'],
        ...(closeAlerts ? { securitySolutionAlertsV1: ['all'], siemV5: ['read'] } : {}),
      },
      spaces: [spaceId],
    },
  ],
});
