/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSetupGuide } from './connector_spec';
import { getConnectorSpec } from './get_connector_spec';

/** Returns the setup guide of the registered spec for this type id, if it has one. */
export const getConnectorSetupGuide = (actionTypeId: string): ConnectorSetupGuide | undefined =>
  getConnectorSpec(actionTypeId)?.auth?.setupGuide;
