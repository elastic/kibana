/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ParsedPanel } from '../../../../../../../../common/siem_migrations/parsers/types';
import { buildGrid } from '../../sub_graphs/translate_panel/nodes/translation_result/panel_builders';
import type { MigrationDashboardPanel } from '../../sub_graphs/translate_panel/nodes/translation_result/panel_builders';

/** Builds a markdown dashboard panel from the panel position and message. */
export const createMarkdownPanel = (
  message: string,
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => ({
  id: parsedPanel.id,
  type: 'markdown',
  grid: buildGrid(parsedPanel),
  config: { title: parsedPanel.title, content: message },
});
