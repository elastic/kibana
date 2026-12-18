/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SerializedTimeRange, SerializedTitles } from '@kbn/presentation-publishing-schemas';

type PanelSettingKey =
  | Exclude<keyof SerializedTitles, 'title' | 'description'>
  | keyof SerializedTimeRange
  | 'drilldowns';

// a Record so that a panel setting added to or renamed in the schemas fails the type check here
const PANEL_SETTINGS: Record<PanelSettingKey, true> = {
  hide_title: true,
  hide_border: true,
  time_range: true,
  drilldowns: true,
};

/**
 * Panel-level settings that sit beside a panel type's own keys in `config` and that no
 * panel builder writes. `title` and `description` are left out: builders own them and may
 * omit them on purpose (e.g. titleless metric panels). `drilldowns` is listed by hand
 * because its schema is built at runtime.
 */
export const PANEL_SETTINGS_KEYS = Object.keys(PANEL_SETTINGS) as readonly PanelSettingKey[];
