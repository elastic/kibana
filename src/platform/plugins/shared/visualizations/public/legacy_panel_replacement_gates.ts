/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const gates: Array<() => boolean> = [];

/**
 * Registers a gate for replacing by-reference legacy visualization panels when a dashboard loads,
 * such as a vis type's feature flag. Panels are sent for replacement only when a gate is open.
 */
export const registerLegacyPanelReplacementGate = (gate: () => boolean): void => {
  gates.push(gate);
};

/** Whether any registered gate for replacing by-reference legacy visualization panels is open. */
export const isLegacyPanelReplacementEnabled = (): boolean => gates.some((gate) => gate());
