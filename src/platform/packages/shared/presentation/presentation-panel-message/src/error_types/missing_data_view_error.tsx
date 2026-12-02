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
import { PresentationPanelError } from '../types';

export class MissingDataViewError extends PresentationPanelError {
  constructor(dataViewIds: string | readonly string[]) {
    const ids = typeof dataViewIds === 'string' ? [dataViewIds] : dataViewIds;
    const count = ids.length;
    super({
      severity: 'warning',
      title: i18n.translate('presentationPanelMessage.dataViewError.title', {
        defaultMessage: '{count, plural, one {Data view} other {Data views}} not found',
        values: { count },
      }),
      body: (
        <FormattedMessage
          id="embeddableApi.panelMessage.dataSourceNotFound.body"
          defaultMessage="This panel expects data from {count, plural, one {a source} other {sources}} ({count, plural, one {id} other {ids}}: {dataViewIds}) that could not be found. Check that {count, plural, one {this data source looks} other {these data sources look}} correct, then try again."
          values={{ count, dataViewIds: ids.join(', ') }}
        />
      ),
    });
  }
}
