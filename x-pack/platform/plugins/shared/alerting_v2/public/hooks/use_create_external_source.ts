/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation } from '@kbn/react-query';
import type { CreateExternalSourceData, ExternalSourceResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '@kbn/alerting-v2-constants';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { enrichHttpErrorMessage } from '../utils/enrich_http_error';
import {
  ALERTS_PRIVILEGE_LABEL,
  CONNECTORS_PRIVILEGE_LABEL,
} from './use_can_create_external_source';

const CREATE_ERROR_TITLE = i18n.translate('xpack.alertingV2.externalSources.createError', {
  defaultMessage: 'Failed to create the external source',
});

const FORBIDDEN_ERROR_TITLE = i18n.translate('xpack.alertingV2.externalSources.createForbidden', {
  defaultMessage: "You don't have permission to create an external source",
});

const FORBIDDEN_ERROR_MESSAGE = i18n.translate(
  'xpack.alertingV2.externalSources.createForbiddenMessage',
  {
    defaultMessage:
      'Creating an external source requires the privileges {alertsPrivilege} and {connectorsPrivilege}. Contact your administrator for assistance.',
    values: {
      alertsPrivilege: ALERTS_PRIVILEGE_LABEL,
      connectorsPrivilege: CONNECTORS_PRIVILEGE_LABEL,
    },
  }
);

const getErrorToastOptions = (error: Error) =>
  isHttpFetchError(error) && error.response?.status === 403
    ? { title: FORBIDDEN_ERROR_TITLE, toastMessage: FORBIDDEN_ERROR_MESSAGE }
    : { title: CREATE_ERROR_TITLE };

/** Creates an external source and the connector it receives events through. */
export const useCreateExternalSource = () => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  return useMutation<ExternalSourceResponse, Error, CreateExternalSourceData>({
    mutationFn: (data) =>
      http.post<ExternalSourceResponse>(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
        body: JSON.stringify(data),
      }),
    onError: (error) => {
      toasts.addError(enrichHttpErrorMessage(error), getErrorToastOptions(error));
    },
  });
};
