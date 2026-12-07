/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { LegacyPanelReplacement } from './types';

export interface LegacyPanelReplacementRegistry {
  /** Registers the replacement of legacy visualization panels of `visType`, once per vis type. */
  registerLegacyPanelReplacement: (visType: string, replacement: LegacyPanelReplacement) => void;
  getLegacyPanelReplacement: (visType: string) => LegacyPanelReplacement | undefined;
}

/** Creates the registry of legacy visualization panel replacements, keyed by vis type. */
export const getLegacyPanelReplacementRegistry = (): LegacyPanelReplacementRegistry => {
  const replacements = new Map<string, LegacyPanelReplacement>();

  return {
    registerLegacyPanelReplacement: (visType: string, replacement: LegacyPanelReplacement) => {
      if (replacements.has(visType)) {
        throw new Error(
          `Legacy panel replacement for vis type "${visType}" is already registered.`
        );
      }
      replacements.set(visType, replacement);
    },
    getLegacyPanelReplacement: (visType: string) => replacements.get(visType),
  };
};
