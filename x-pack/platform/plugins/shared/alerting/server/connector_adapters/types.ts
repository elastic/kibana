/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ObjectType } from '@kbn/config-schema';
import type { KibanaRequest } from '@kbn/core/server';
import type { RuleTypeParams, SanitizedRule } from '../../common';
import type { CombinedSummarizedAlerts } from '../types';

type Rule = Pick<SanitizedRule<RuleTypeParams>, 'id' | 'name' | 'tags' | 'consumer'> & {
  producer: string;
  ruleTypeId: string;
};

export interface ConnectorAdapterParams {
  [x: string]: unknown;
}

interface BuildActionParamsArgs<RuleActionParams> {
  alerts: CombinedSummarizedAlerts;
  rule: Rule;
  params: RuleActionParams;
  spaceId: string;
  ruleUrl?: string;
}

export interface ConnectorAdapter<
  RuleActionParams extends ConnectorAdapterParams = ConnectorAdapterParams,
  ConnectorParams extends ConnectorAdapterParams = ConnectorAdapterParams,
> {
  connectorTypeId: string;
  /**
   * The schema of the action persisted
   * in the rule. The schema will be validated
   * when a rule is created or updated.
   * The schema should be backwards compatible
   * and should never introduce any breaking
   * changes.
   */
  ruleActionParamsSchema: ObjectType;
  /**
   * Optional asynchronous validation of the persisted action params, run when a
   * rule is created or updated, after the request is authorized. Use it for checks
   * that need a lookup, such as verifying a referenced object exists. Throw
   * `Boom.badRequest` to reject invalid params; any other error, such as an
   * authorization or transient storage failure, is passed through unchanged.
   */
  validateRuleActionParams?: (args: {
    params: RuleActionParams;
    request: KibanaRequest;
  }) => Promise<void>;
  buildActionParams: (args: BuildActionParamsArgs<RuleActionParams>) => ConnectorParams;
  getKibanaPrivileges?: (args: { consumer: string; producer: string }) => string[];
}
