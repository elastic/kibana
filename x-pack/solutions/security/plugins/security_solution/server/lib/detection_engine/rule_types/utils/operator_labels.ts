/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ListOperatorTypeEnum } from '@kbn/securitysolution-io-ts-list-types';

/** The entry types that the end of the query writes, with their operator as the exceptions UI names it: the included form, then the excluded form. */
const OPERATOR_LABELS: Readonly<Record<string, readonly [included: string, excluded: string]>> = {
  [ListOperatorTypeEnum.MATCH]: ['is', 'is not'],
  [ListOperatorTypeEnum.MATCH_ANY]: ['is one of', 'is not one of'],
  [ListOperatorTypeEnum.WILDCARD]: ['matches', 'does not match'],
  [ListOperatorTypeEnum.EXISTS]: ['exists', 'does not exist'],
};

/** The operator of an entry as the exceptions UI names it. An entry type that the end of the query does not write keeps its type as the label. */
export const getOperatorLabel = (entryType: string, excluded: boolean): string => {
  const [included, notIncluded] = OPERATOR_LABELS[entryType] ?? [entryType, entryType];
  return excluded ? notIncluded : included;
};
