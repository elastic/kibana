/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BreakingChange } from './breaking_rules';
import { getRulePolicy, isIgnoredRule, isPromotedRule, isReportOnlyRule } from './rule_policy';

export interface OasdiffEntry {
  id: string;
  text: string;
  level: number;
  operation: string;
  path: string;
  source: string;
  operationId?: string;
  component?: string;
}

const ID_TO_TYPE: Readonly<Record<string, BreakingChange['type']>> = {
  'api-path-removed-without-deprecation': 'path_removed',
  'api-removed-without-deprecation': 'method_removed',
  'api-removed-before-sunset': 'method_removed',
  'request-property-removed': 'request_property_removed',
  'request-parameter-removed': 'parameter_removed',
  'response-required-property-removed': 'response_property_removed',
  'response-optional-property-removed': 'response_property_removed',
  'request-body-additional-properties-narrowed': 'request_body_tightened',
  'request-property-additional-properties-narrowed': 'request_body_tightened',
};

// Errors are included on oasdiff's own level. Warnings are included only when the
// declared policy promotes them or keeps them as report-only. A rule the policy
// ignores is dropped at either level.
const isIncluded = ({ id, level }: OasdiffEntry): boolean =>
  !isIgnoredRule(id) && (level >= 3 || isPromotedRule(id) || isReportOnlyRule(id));

/**
 * Whether a rule's `source` is a location in the spec. Kibana's own `kbn:` rules
 * set it to a JSON pointer. oasdiff sets it to the path of the spec file it read,
 * which changes per CI agent and per distribution, so it can't identify a change.
 */
export const hasLocationSource = (oasdiffId: string): boolean => oasdiffId.startsWith('kbn:');

const mapEntryToBreakingChange = ({
  id,
  path,
  operation,
  text,
  source,
}: OasdiffEntry): BreakingChange => {
  const type = ID_TO_TYPE[id] ?? 'operation_breaking';
  const policy = getRulePolicy(id);
  return {
    type,
    path,
    method: type === 'path_removed' ? undefined : operation,
    reason: text,
    oasdiffId: id,
    ...(hasLocationSource(id) ? { source } : {}),
    ...(policy?.disposition === 'report_only'
      ? { reportOnly: true, policyReason: policy.reason }
      : {}),
  };
};

export const parseOasdiff = (entries: OasdiffEntry[]): BreakingChange[] =>
  entries.filter(isIncluded).map(mapEntryToBreakingChange);
