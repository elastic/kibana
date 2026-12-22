/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation } from '@kbn/react-query';
import { INTERNAL_BASE_ACTION_API_PATH } from '@kbn/actions-plugin/common';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { buildPath } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { enrichHttpErrorMessage } from '../utils/enrich_http_error';

const ROTATE_EVENT_TOKEN_PATH = `${INTERNAL_BASE_ACTION_API_PATH}/connector/{id}/_rotate_event_token`;

const ROTATE_ERROR_TITLE = i18n.translate('xpack.alertingV2.externalSources.tokenError', {
  defaultMessage: 'Failed to generate the ingest token',
});

const MISSING_TOKEN_MESSAGE = i18n.translate('xpack.alertingV2.externalSources.tokenMissing', {
  defaultMessage: 'The server did not return an ingest token.',
});

export interface ExternalSourceIngestToken {
  ingestToken: string;
}

/** Mints a new ingest token for a connector id. The token is returned once and cannot be read again. */
export const useRotateExternalSourceToken = () => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  return useMutation<ExternalSourceIngestToken, Error, string>({
    mutationFn: async (connectorId) => {
      const { ingest_token: ingestToken } = await http.post<{ ingest_token?: string }>(
        buildPath(ROTATE_EVENT_TOKEN_PATH, { id: connectorId })
      );
      if (typeof ingestToken !== 'string' || ingestToken.length === 0) {
        throw new Error(MISSING_TOKEN_MESSAGE);
      }
      return { ingestToken };
    },
    onError: (error) => {
      toasts.addError(enrichHttpErrorMessage(error), { title: ROTATE_ERROR_TITLE });
    },
  });
};
