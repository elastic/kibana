/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelMessageProps } from './panel_message';
import type { PanelMessageContext, PanelMessageMapper } from './mappers/types';
import { mapCircuitBreaker } from './mappers/circuit_breaker_mapper';
import { mapUnknownIndex } from './mappers/unknown_index_mapper';
import { mapUnknownColumn } from './mappers/unknown_column_mapper';
import { mapMissingDataSource } from './mappers/missing_data_source_mapper';
import { mapUnauthorizedIndex } from './mappers/unauthorized_index_mapper';

/** Checked in order: the first mapper that recognizes the error wins. */
const PANEL_MESSAGE_MAPPERS: readonly PanelMessageMapper[] = [
  mapUnknownIndex,
  mapUnknownColumn,
  mapMissingDataSource,
  mapCircuitBreaker,
  mapUnauthorizedIndex,
];

/** Returns the standard message a panel shows for an error, or undefined to keep the existing error rendering. */
export const resolvePanelMessage = (
  error: Error,
  context?: PanelMessageContext
): PanelMessageProps | undefined => {
  for (const mapper of PANEL_MESSAGE_MAPPERS) {
    const panelMessage = mapper(error, context);
    if (panelMessage) return panelMessage;
  }
  return undefined;
};
