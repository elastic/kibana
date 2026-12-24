/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { DataSourceNames } from './data_source_names';
import type { PanelMessageMapper } from './types';

const DATA_VIEW_SAVED_OBJECT_TYPE = 'index-pattern';

/** A `SavedObjectNotFound` reports several missing data views as one ID; the IDs are joined by ',' */
const ID_SEPARATOR = ', ';

/** Shows a missing data view as the "Data view not found" message */
export const mapMissingDataSource: PanelMessageMapper = (error, context) => {
  if (!(error instanceof SavedObjectNotFound)) return undefined;
  if (error.savedObjectType !== DATA_VIEW_SAVED_OBJECT_TYPE) return undefined;

  const { savedObjectId } = error;
  const names = savedObjectId ? savedObjectId.split(ID_SEPARATOR) : [];
  return {
    severity: 'error',
    title: i18n.translate('presentationPanelMessage.dataViewNotFound.title', {
      defaultMessage: 'Data view not found',
    }),
    // Data views are installed together with their dashboards, so a missing one is never
    // waiting on data to arrive; the copy therefore does not suggest waiting.
    body: (
      <FormattedMessage
        id="presentationPanelMessage.dataViewNotFound.body"
        defaultMessage="{count, plural, one {This panel expects data from the {names} data view. Make sure this data view is available, or edit the panel to use another one.} other {This panel expects data from the {names} data views. Make sure these data views are available, or edit the panel to use other ones.}}"
        values={{ count: names.length, names: <DataSourceNames names={names} /> }}
      />
    ),
    primaryAction: context?.editAction,
    'data-test-subj': 'dataSourceNotFoundMessage',
  };
};
