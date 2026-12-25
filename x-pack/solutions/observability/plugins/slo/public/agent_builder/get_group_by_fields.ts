/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALL_VALUE } from '@kbn/slo-constants';
import type { CreateSLOInput } from '@kbn/slo-schema';

/** Returns the fields a definition groups by; the SLO API reads `*` and an empty value as no grouping. */
export const getGroupByFields = (groupBy: CreateSLOInput['groupBy']): string[] =>
  [groupBy ?? []].flat().filter((field) => field !== '' && field !== ALL_VALUE);
