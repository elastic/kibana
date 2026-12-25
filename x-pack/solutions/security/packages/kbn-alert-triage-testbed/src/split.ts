/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from './canonical';
import type { Split } from './schema';

export const assignSplit = (scenarioId: string, seed: string, testShare = 0.5): Split => {
  const fraction = parseInt(sha256(`${seed}:${scenarioId}`).slice(0, 8), 16) / 0x100000000;
  return fraction < testShare ? 'test' : 'dev';
};
