/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelReplacement } from '@kbn/embeddable-plugin/public';
import {
  LEGACY_PANEL_REPLACEMENT_API_PATH,
  LEGACY_PANEL_REPLACEMENT_API_VERSION,
} from '../../common/constants';
import type { VisualizeEmbeddableState } from '../../common/embeddable/types';
import { isLegacyPanelReplacementEnabled } from '../legacy_panel_replacement_gates';
import { getHttp } from '../services';

interface LegacyPanelReplacementResponse {
  replacementPanel?: PanelReplacement;
}

/**
 * The legacy visualization panel's `getReplacementPanel`: asks the server to replace a by-reference
 * panel using the replacement registered for its vis type, when a replacement gate is open.
 */
export const getReplacementPanel = async (
  config: VisualizeEmbeddableState
): Promise<PanelReplacement | undefined> => {
  if (!('savedObjectId' in config) || !config.savedObjectId) return;
  if (!isLegacyPanelReplacementEnabled()) return;

  const { replacementPanel } = await getHttp().post<LegacyPanelReplacementResponse>(
    LEGACY_PANEL_REPLACEMENT_API_PATH,
    { version: LEGACY_PANEL_REPLACEMENT_API_VERSION, body: JSON.stringify(config) }
  );
  return replacementPanel;
};
