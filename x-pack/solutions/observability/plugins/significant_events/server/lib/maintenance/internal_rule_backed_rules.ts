/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InternalRulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { SpaceId } from '@kbn/core-spaces-common';

/** Lists and disables the rules backing KI queries without a user request. */
export interface InternalRuleBackedRules {
  /** Rule ids backing the queries of one space. */
  listRuleIds: (spaceId: SpaceId) => Promise<string[]>;
  bulkDisableRules: InternalRulesClientApi['bulkDisableRules'];
}
