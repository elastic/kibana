/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Dynamic path-parameter markers resolved on the client against live Kibana APIs.
 * Kept separate from Elasticsearch's `{index}` / `{field}` factories so the two
 * autocomplete engines never cross-contaminate.
 */
export const KIBANA_DYNAMIC_VALUE_TYPES = {
  SPACE_ID: 'kibana_space_id',
  DATA_VIEW_ID: 'kibana_data_view_id',
  CONNECTOR_ID: 'kibana_connector_id',
  RULE_ID: 'kibana_rule_id',
} as const;

export type KibanaDynamicValueType =
  (typeof KIBANA_DYNAMIC_VALUE_TYPES)[keyof typeof KIBANA_DYNAMIC_VALUE_TYPES];

interface DynamicPathParamRule {
  readonly patternPrefix: string;
  readonly paramName: string;
  readonly valueType: KibanaDynamicValueType;
}

const DYNAMIC_PATH_PARAM_RULES: readonly DynamicPathParamRule[] = [
  {
    patternPrefix: 'api/spaces/space/',
    paramName: 'id',
    valueType: KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID,
  },
  {
    patternPrefix: 'api/data_views/data_view/',
    paramName: 'viewId',
    valueType: KIBANA_DYNAMIC_VALUE_TYPES.DATA_VIEW_ID,
  },
  {
    patternPrefix: 'api/actions/connector/',
    paramName: 'id',
    valueType: KIBANA_DYNAMIC_VALUE_TYPES.CONNECTOR_ID,
  },
  {
    patternPrefix: 'api/alerting/rule/',
    paramName: 'id',
    valueType: KIBANA_DYNAMIC_VALUE_TYPES.RULE_ID,
  },
];

/** Resolves a curated dynamic cluster-value marker for a Kibana route path parameter, if known. */
export const resolveKibanaDynamicPathParam = (
  pattern: string,
  paramName: string
): KibanaDynamicValueType | undefined => {
  if (paramName === 'space_id') {
    return KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID;
  }
  const normalizedPattern = pattern.replace(/^s\/\{space_id\}\//, '');
  const matched = DYNAMIC_PATH_PARAM_RULES.find(
    (rule) => normalizedPattern.startsWith(rule.patternPrefix) && rule.paramName === paramName
  );
  return matched?.valueType;
};
