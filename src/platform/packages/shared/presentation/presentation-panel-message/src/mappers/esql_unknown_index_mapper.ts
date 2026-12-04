/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EsqlUnknownIndexError } from '@kbn/search-errors';
import { MissingDataSourceError } from '../errors/missing_data_source_error';
import type { PanelMessageProps } from '../types';
import { mapMissingDataSource } from './missing_data_source_mapper';
import type { PanelMessageContext, PanelMessageMapper } from './types';

/** Shows an ES|QL query over missing data sources as the standard missing data source message. */
export const mapEsqlUnknownIndex: PanelMessageMapper = (
  error: Error,
  context?: PanelMessageContext
): PanelMessageProps | undefined => {
  const unknownIndexError = [error, error.cause].find(
    (candidate): candidate is EsqlUnknownIndexError => candidate instanceof EsqlUnknownIndexError
  );
  if (!unknownIndexError) return undefined;

  const panelMessage = mapMissingDataSource(
    new MissingDataSourceError(
      { kind: 'index', names: unknownIndexError.indexNames },
      { cause: unknownIndexError }
    ),
    context
  );
  if (!panelMessage) return undefined;

  // The inspector shows the raw Elasticsearch error, which is more useful than a stack trace here.
  return { ...panelMessage, onViewDetails: unknownIndexError.openInInspector };
};
