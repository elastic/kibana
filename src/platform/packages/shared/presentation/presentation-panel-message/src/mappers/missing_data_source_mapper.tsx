/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { getDataSourceNotFoundMessage } from './data_source_not_found_message';
import type { PanelMessageMapper } from './types';

const DATA_VIEW_SAVED_OBJECT_TYPE = 'index-pattern';

/** Several ids are joined with this separator into the `id` of a single `SavedObjectNotFound`. */
const ID_SEPARATOR = ', ';

/** Shows a missing data view as the "Data not found" message. */
export const mapMissingDataSource: PanelMessageMapper = (error) => {
  if (!(error instanceof SavedObjectNotFound)) return undefined;
  if (error.savedObjectType !== DATA_VIEW_SAVED_OBJECT_TYPE) return undefined;

  const { savedObjectId } = error;
  return getDataSourceNotFoundMessage(savedObjectId ? savedObjectId.split(ID_SEPARATOR) : []);
};
