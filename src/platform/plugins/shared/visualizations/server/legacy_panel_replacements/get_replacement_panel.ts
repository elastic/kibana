/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelReplacement } from '@kbn/embeddable-plugin/server';
import type { VisualizeEmbeddableState } from '../../common/embeddable/types';
import type { LegacyPanelReplacement } from './types';

/**
 * The legacy visualization panel's `getReplacementPanel`: replaces a by-value panel using the
 * replacement registered for its vis type. By-reference panels are left unchanged.
 */
export const getLegacyVisReplacementPanel =
  (getLegacyPanelReplacement: (visType: string) => LegacyPanelReplacement | undefined) =>
  (config: VisualizeEmbeddableState): PanelReplacement | undefined => {
    if ('savedObjectId' in config && config.savedObjectId) return;
    if (!('savedVis' in config) || !config.savedVis) return;
    const { savedVis, ...state } = config;

    const replacement = getLegacyPanelReplacement(savedVis.type);
    if (!replacement) return;

    const replacementConfig = replacement.replace({ savedVis, panelConfig: state });
    return replacementConfig && { type: replacement.to, config: replacementConfig };
  };
