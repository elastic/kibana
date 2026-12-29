/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createToken } from '@kbn/core-di';
import type { NightshiftSpaceGate as NightshiftSpaceGateContract } from '@kbn/nightshift-shared';

/**
 * The spaces the engine runs in: the default space, or every space once
 * `nightshift.multiSpace.enabled` is on. The plugin's start follows the flag.
 */
export const NightshiftSpaceGate = createToken<NightshiftSpaceGateContract>(
  'nightshiftDetection.NightshiftSpaceGate'
);
