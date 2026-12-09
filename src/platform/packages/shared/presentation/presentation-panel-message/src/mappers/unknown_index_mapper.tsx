/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { UnknownIndexError } from '@kbn/search-errors';
import { getDataSourceNotFoundMessage } from './data_source_not_found_message';
import type { PanelMessageMapper } from './types';

/** Shows a search over missing data sources as the "Data source not found" message. */
export const mapUnknownIndex: PanelMessageMapper = (error) => {
  if (!(error instanceof UnknownIndexError)) return undefined;

  const { indexNames: names } = error;
  return {
    ...getDataSourceNotFoundMessage(names),
    onViewDetails: error.openInInspector,
    'data-test-subj': 'dataSourceNotFoundMessage',
  };
};
