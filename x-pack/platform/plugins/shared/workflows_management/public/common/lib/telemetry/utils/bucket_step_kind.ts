/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBuiltInStepDefinition, isBuiltInStepType, isTriggerType } from '@kbn/workflows';

/**
 * Buckets a step or trigger type for telemetry, so a connector or custom type never leaves the
 * browser by its full id: a built-in type is sent as is, everything else as its category.
 *
 * `isCustomType` tells a type that another plugin registered (a custom step or trigger) apart from
 * a connector.
 */
export const bucketStepKind = (
  type: string,
  isCustomType: (type: string) => boolean = () => false
): string => {
  if (isBuiltInStepType(type) || getBuiltInStepDefinition(type) || isTriggerType(type)) return type;
  if (type === 'elasticsearch' || type.startsWith('elasticsearch.')) return 'elasticsearch';
  if (type === 'kibana' || type.startsWith('kibana.')) return 'kibana';
  if (isCustomType(type)) return 'custom';
  return 'connector';
};
