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
import { RemoteClusterNotFoundError } from '@kbn/search-errors';
import type { PanelMessageMapper } from './types';

/** Shows a search over a remote cluster that is not set up as the "Remote cluster not found" message */
export const mapRemoteClusterNotFound: PanelMessageMapper = (error, context) => {
  if (!(error instanceof RemoteClusterNotFoundError)) return undefined;

  return {
    severity: 'error',
    title: i18n.translate('presentationPanelMessage.remoteClusterNotFound.title', {
      defaultMessage: 'Remote cluster not found',
    }),
    body: (
      <FormattedMessage
        id="presentationPanelMessage.remoteClusterNotFound.body"
        defaultMessage="This panel expects data from the {name} remote cluster. Make sure this remote cluster is set up, or edit the panel to use another data source."
        values={{ name: error.clusterName }}
      />
    ),
    primaryAction: context?.editAction,
    onViewDetails: error.openInInspector,
    'data-test-subj': 'remoteClusterNotFoundMessage',
  };
};
