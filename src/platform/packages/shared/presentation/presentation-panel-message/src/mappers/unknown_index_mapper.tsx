/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { UnknownIndexError } from '@kbn/search-errors';
import { DataSourceNames } from './data_source_names';
import type { PanelMessageMapper } from './types';

/** Shows a search over missing data sources as the "Data not found" message */
export const mapUnknownIndex: PanelMessageMapper = (error, context) => {
  if (!(error instanceof UnknownIndexError)) return undefined;

  const { indexNames: names } = error;
  return {
    severity: 'warning',
    title: i18n.translate('presentationPanelMessage.dataSourceNotFound.title', {
      defaultMessage: 'Data source not found',
    }),
    body: (
      <FormattedMessage
        id="presentationPanelMessage.dataSourceNotFound.body"
        defaultMessage="{count, plural, one {This panel expects data from the {names} data source. Check that this data source looks correct, or wait for it to receive data, then try again.} other {This panel expects data from the {names} data sources. Check that these data sources look correct, or wait for them to receive data, then try again.}}"
        values={{ count: names.length, names: <DataSourceNames names={names} /> }}
      />
    ),
    primaryAction: context?.editAction,
    onViewDetails: error.openInInspector,
    'data-test-subj': 'dataSourceNotFoundMessage',
  };
};
