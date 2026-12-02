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
  constructor(dataViewName: string) {
    super({
      severity: 'warning',
      title: i18n.translate('presentationPanelMessage.dataViewError.title', {
        defaultMessage: 'Data view not found',
      }),
      body: (
        <FormattedMessage
          id="embeddableApi.panelMessage.dataSourceNotFound.body"
          defaultMessage="This panel expects data from a source (id: {dataViewName}) that could not be found. Check that this data source looks correct, or wait for it to receive data, then try again."
          values={{ dataViewName }}
        />
      ),
    });
  }
}
