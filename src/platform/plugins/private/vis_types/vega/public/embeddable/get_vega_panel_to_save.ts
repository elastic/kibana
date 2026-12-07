/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelReplacement } from '@kbn/embeddable-plugin/public';
import { VISUALIZE_EMBEDDABLE_TYPE } from '@kbn/visualizations-common';
import { isVegaLegacyReferenceState, type VegaPanelState } from '../../common/utils';

/**
 * The Vega panel's `getPanelToSave`: a legacy-referencing panel is never stored, so it is stored as
 * the by-reference legacy visualization panel it replaced, with its current panel settings.
 */
export const getVegaPanelToSave = (state: VegaPanelState): PanelReplacement | undefined => {
  if (!isVegaLegacyReferenceState(state)) return;
  const { legacy_ref_id: savedObjectId, ...panelSettings } = state;
  return { type: VISUALIZE_EMBEDDABLE_TYPE, config: { ...panelSettings, savedObjectId } };
};
