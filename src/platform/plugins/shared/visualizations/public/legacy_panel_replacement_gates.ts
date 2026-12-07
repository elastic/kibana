/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MaybePromise } from '@kbn/utility-types';

const gates: Array<() => MaybePromise<boolean>> = [];

/**
 * Registers a gate for replacing by-reference legacy visualization panels when a dashboard loads,
 * such as a vis type's feature flag. Panels are sent for replacement only when a gate is open.
 */
export const registerLegacyPanelReplacementGate = (gate: () => MaybePromise<boolean>) => {
  gates.push(gate);
};

/** Whether any registered gate for replacing by-reference legacy visualization panels is open. */
export const isLegacyPanelReplacementEnabled = async (): Promise<boolean> => {
  const open = await Promise.all(
    gates.map(async (gate) => {
      try {
        return await gate();
      } catch (e) {
        return false;
      }
    })
  );
  return open.some(Boolean);
};
