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
export type ConnectorFormNextStep = 'authorize' | 'discover';

export interface ConnectorFormFlow {
  /**
   * Provided while creating a connector. Creates it from the current form values, then runs `step`
   * on the same form, so a field that needs a saved connector does not make the user enter the
   * form twice.
   */
  saveAndContinue?: (step: ConnectorFormNextStep) => Promise<void>;
  /** The id of the connector created by `saveAndContinue`, once there is one. */
  savedConnectorId?: string;
  /** The step the user asked for; the field runs it once the connector exists. */
  pendingStep?: ConnectorFormNextStep;
  /** Called when the field starts `pendingStep`, so it does not run again. */
  consumePendingStep?: () => void;
}

export const ConnectorFormFlowContext = createContext<ConnectorFormFlow>({});
