/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { PluginSetupContract } from '../../plugin';
import {
  materializeDeclarativeConnectorSpec,
  parseDeclarativeConnectorSpec,
} from '../declarative_connectors';
import { createConnectorTypeFromSpec } from '../single_file_connectors/create_connector_from_spec';
import type { CatalogActionType, StoredCatalogDefinition } from './types';

export type BuildTypeFromStoredSpec = (
  definition: StoredCatalogDefinition,
  actions: PluginSetupContract,
  logger: Logger
) => CatalogActionType;

export const buildTypeFromStoredSpec: BuildTypeFromStoredSpec = (definition, actions, logger) => {
  const parsed = parseDeclarativeConnectorSpec(definition.yaml, {
    dropUnsupportedAuthTypes: { logger },
  });
  const { connectorId, version } = definition;

  if (parsed.id !== connectorId || parsed.version !== version) {
    throw new Error(
      `Stored catalog row "${connectorId}" version ${version} holds a spec for "${parsed.id}" version ${parsed.version}.`
    );
  }

  const spec = materializeDeclarativeConnectorSpec(parsed);

  return createConnectorTypeFromSpec(spec, actions);
};
