/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createContext } from 'react';

/** What a connector form field does once its connector has been saved. */
export interface ConnectorFormFlow {
  /**
   * Provided while creating a connector. Saves the current form values and keeps the form open, so
   * a field that needs a saved connector does not make the user enter the form twice. Resolves to
   * whether the connector was saved.
   */
  saveAndContinue?: () => Promise<boolean>;
  /** The id of the connector created by `saveAndContinue`, once there is one. */
  savedConnectorId?: string;
}

export const ConnectorFormFlowContext = createContext<ConnectorFormFlow>({});
