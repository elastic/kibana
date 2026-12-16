/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit, pick } from 'lodash';
import { PANEL_SETTINGS_KEYS, type AttachmentPanel } from '@kbn/agent-builder-dashboards-common';

/** Picks the panel-level settings set on a panel config, so edits can carry them over. */
export const pickPanelSettings = (config: AttachmentPanel['config']): AttachmentPanel['config'] =>
  pick(config, PANEL_SETTINGS_KEYS);

/** Omits the panel-level settings from a panel config, leaving what panel resolvers rebuild. */
export const omitPanelSettings = (config: AttachmentPanel['config']): AttachmentPanel['config'] =>
  omit(config, PANEL_SETTINGS_KEYS);
