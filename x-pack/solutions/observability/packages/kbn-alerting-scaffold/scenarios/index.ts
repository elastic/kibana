/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Scenario } from '../lib/types';
import { orcaBench } from './orca_bench';

export const scenarios: Record<string, Scenario> = {
  orca_bench: orcaBench,
};
