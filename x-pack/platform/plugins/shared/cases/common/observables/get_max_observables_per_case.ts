/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_OBSERVABLES_PER_CASE, MAX_STORED_OBSERVABLES_PER_CASE } from '../constants';

/**
 * The observables limit per case, counted across both stores: 10,000 while new observables are saved
 * as `cases-observables` objects (OBSERVABLES_TYPE_WRITES_FEATURE_FLAG on), 50 otherwise.
 */
export const getMaxObservablesPerCase = (typeWritesEnabled: boolean): number =>
  typeWritesEnabled ? MAX_STORED_OBSERVABLES_PER_CASE : MAX_OBSERVABLES_PER_CASE;
