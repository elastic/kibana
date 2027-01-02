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
import { UnauthorizedIndexError } from '@kbn/search-errors';
import { DataSourceNames } from './data_source_names';
import type { PanelMessageMapper } from './types';

/** Shows a search over data the user can't read as the "No access to some data" message */
export const mapUnauthorizedIndex: PanelMessageMapper = (error) => {
  if (!(error instanceof UnauthorizedIndexError)) return undefined;

  return {
    severity: 'warning',
    title: i18n.translate('presentationPanelMessage.noDataAccess.title', {
      defaultMessage: 'No access to some data',
    }),
    body: (
      <FormattedMessage
        id="presentationPanelMessage.noDataAccess.body"
        defaultMessage="You don't have permission to read {names}. Ask your administrator for access."
        values={{ names: <DataSourceNames names={error.indexNames} /> }}
      />
    ),
    // No primary action: users can't grant themselves access.
    onViewDetails: error.openInInspector,
    'data-test-subj': 'noDataAccessMessage',
  };
};
