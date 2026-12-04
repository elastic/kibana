/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mapEsqlUnknownIndex } from './mappers/esql_unknown_index_mapper';
import { mapMissingDataSource } from './mappers/missing_data_source_mapper';
import type { PanelMessageContext, PanelMessageMapper } from './mappers/types';
import { isPresentationPanelError } from './errors/presentation_panel_error';
import type { PanelMessageProps } from './types';

/** Checked in order: the first mapper that recognizes the error wins */
const PANEL_MESSAGE_MAPPERS: readonly PanelMessageMapper[] = [
  mapMissingDataSource,
  mapEsqlUnknownIndex,
];

/**
 * Picks the message a panel shows for an error:
 * 1. a message the embeddable built itself (`PresentationPanelError`)
 * 2. the standard message from the first mapper that recognizes the error
 * 3. `undefined`, so the caller keeps its existing error rendering
 */
export const resolvePanelMessage = (
  error: Error,
  context?: PanelMessageContext
): PanelMessageProps | undefined => {
  if (isPresentationPanelError(error)) return error.panelMessage;

  for (const mapper of PANEL_MESSAGE_MAPPERS) {
    const panelMessage = mapper(error, context);
    if (panelMessage) return panelMessage;
  }
  return undefined;
};
