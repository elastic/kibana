/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DeclarativeConnectorSpec } from '@kbn/actions-plugin/server/lib/declarative_connectors';
import {
  materializeDeclarativeConnectorSpec,
  parseDeclarativeConnectorSpec,
} from '@kbn/actions-plugin/server/lib/declarative_connectors';
import { errorMessage } from '../emulator/schema/error_message';

export type DeclarativeSpecCheck =
  | { readonly valid: true; readonly actions: readonly string[] }
  | { readonly valid: false; readonly error: string };

/** Builds the connector as Kibana does; an error that comes from one action names it. */
const materialize = (spec: DeclarativeConnectorSpec): void => {
  materializeDeclarativeConnectorSpec({ ...spec, actions: {} });
  for (const [name, action] of Object.entries(spec.actions)) {
    try {
      materializeDeclarativeConnectorSpec({ ...spec, actions: { [name]: action } });
    } catch (error) {
      throw new Error(`Action "${name}" can't be built: ${errorMessage(error)}`);
    }
  }
};

/** Whether Kibana can parse a declarative spec and build its connector, and the actions it declares. */
export const checkDeclarativeSpec = (yaml: string): DeclarativeSpecCheck => {
  try {
    const spec = parseDeclarativeConnectorSpec(yaml);
    materialize(spec);
    return { valid: true, actions: Object.keys(spec.actions) };
  } catch (error) {
    return { valid: false, error: errorMessage(error) };
  }
};
