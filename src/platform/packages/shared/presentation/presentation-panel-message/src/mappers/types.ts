/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PanelMessageAction, PanelMessageProps } from '../panel_message';

/** What the panel can offer the user, beyond the error itself. */
export interface PanelMessageContext {
  /** Opens the panel's editor. Only set when the user can edit the panel. */
  readonly editAction?: PanelMessageAction;
  /** Refreshes every panel on the dashboard. Only set when the panel is on a dashboard. */
  readonly refreshDashboard?: () => void;
}

/** Returns the panel message for an error it recognizes, or undefined to let the next mapper try. */
export type PanelMessageMapper = (
  error: Error,
  context?: PanelMessageContext
) => PanelMessageProps | undefined;
