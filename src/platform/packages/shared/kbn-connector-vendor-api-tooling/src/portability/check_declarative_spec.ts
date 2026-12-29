/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseDeclarativeConnectorSpec } from '@kbn/actions-plugin/server/lib/declarative_connectors';
import { errorMessage } from '../emulator/schema/error_message';

export type DeclarativeSpecCheck =
  | { readonly valid: true; readonly actions: readonly string[] }
  | { readonly valid: false; readonly error: string };

/** Whether Kibana's own parser accepts a declarative spec, and the actions it declares. */
export const checkDeclarativeSpec = (yaml: string): DeclarativeSpecCheck => {
  try {
    const { actions } = parseDeclarativeConnectorSpec(yaml);
    return { valid: true, actions: Object.keys(actions) };
  } catch (error) {
    return { valid: false, error: errorMessage(error) };
  }
};
