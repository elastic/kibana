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
import { UnknownColumnError } from '@kbn/search-errors';
import { DataSourceNames } from './data_source_names';
import type { PanelMessageMapper } from './types';

/** Shows an ES|QL query over missing columns as the "Field not found" message */
export const mapUnknownColumn: PanelMessageMapper = (error, context) => {
  if (!(error instanceof UnknownColumnError)) return undefined;

  const { columnNames: names } = error;
  return {
    severity: 'warning',
    title: i18n.translate('presentationPanelMessage.fieldNotFound.title', {
      defaultMessage: '{count, plural, one {Field not found} other {# fields not found}}',
      values: { count: names.length },
    }),
    body: (
      <FormattedMessage
        id="presentationPanelMessage.fieldNotFound.esqlBody"
        defaultMessage="Elasticsearch couldn't find {fields}. Check that your data includes {count, plural, one {it} other {them}} and that the query uses the right {count, plural, one {name} other {names}}."
        values={{ count: names.length, fields: <DataSourceNames names={names} /> }}
      />
    ),
    primaryAction: context?.editAction,
    onViewDetails: error.openInInspector,
    'data-test-subj': 'fieldNotFoundMessage',
  };
};
