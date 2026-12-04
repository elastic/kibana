/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { PanelMessage } from './src/panel_message';
export type { PanelMessageAction, PanelMessageProps, PanelMessageSeverity } from './src/types';
export type { PanelMessageContext } from './src/mappers/types';
export {
  PresentationPanelError,
  isPresentationPanelError,
} from './src/errors/presentation_panel_error';
export { MissingDataSourceError } from './src/errors/missing_data_source_error';
export type { MissingDataSourceKind } from './src/errors/missing_data_source_error';
export { resolvePanelMessage } from './src/resolve_panel_message';
