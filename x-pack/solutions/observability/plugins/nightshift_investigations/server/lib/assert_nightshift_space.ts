/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { createNightshiftSpaceGate } from '@kbn/nightshift-shared';
import { getUnsupportedSpaceMessage } from '../routes/error_messages';

/**
 * The spaces Nightshift runs in: the default space, or every space once
 * `nightshift.multiSpace.enabled` is on. The plugin's start follows the flag.
 */
export const nightshiftSpaceGate = createNightshiftSpaceGate();

/** Refuses work in a space Nightshift does not run in. */
export const assertNightshiftSpace = async (spaceId: string): Promise<void> => {
  if (!(await nightshiftSpaceGate.isSupportedSpace(spaceId))) {
    throw Boom.badRequest(getUnsupportedSpaceMessage());
  }
};
