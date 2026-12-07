/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SerializedVis } from '../../common';
import type { VisualizeEmbeddableBaseState } from '../../common/embeddable/types';

export interface LegacyPanelReplacement {
  /** Panel type that replaced panels are returned as. */
  to: string;
  /**
   * Returns the target panel config for a by-value legacy visualization panel, or `undefined` to
   * leave the panel unchanged. Throwing drops the panel with a warning.
   */
  replace: (args: {
    savedVis: SerializedVis;
    /**
     * The rest of the panel config, such as titles, time range and drilldowns. It can include
     * legacy keys that the target panel schema does not accept; the container strips or rejects
     * them when it validates the replacement config.
     */
    panelConfig: VisualizeEmbeddableBaseState;
  }) => Record<string, unknown> | undefined;
  /**
   * Returns the target panel config for a by-reference legacy visualization panel, or `undefined`
   * to keep it a legacy visualization panel. It runs when the browser loads a dashboard, so the
   * replacement panel is never stored. Throwing keeps the panel too.
   */
  replaceByReference?: (args: {
    /** The id of the visualization saved object the panel references. */
    savedObjectId: string;
    savedVis: SerializedVis;
    /** The rest of the panel config, such as titles, time range, drilldowns and `uiState`. */
    panelConfig: VisualizeEmbeddableBaseState & { uiState?: unknown };
  }) => Record<string, unknown> | undefined;
}
