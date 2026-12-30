/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation, useQueryClient } from '@kbn/react-query';
import type { ExternalSourceResponse, UpdateExternalSourceData } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '@kbn/alerting-v2-constants';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { enrichHttpErrorMessage } from '../utils/enrich_http_error';
import { invalidateExternalSourcesContentList } from './invalidate_external_sources_content_list';
import { externalSourceKeys } from './query_key_factory';
import { ALERTS_PRIVILEGE_LABEL } from './use_can_create_external_source';

const UPDATE_ERROR_TITLE = i18n.translate('xpack.alertingV2.externalSources.updateError', {
  defaultMessage: 'Failed to update the external source',
});

const FORBIDDEN_ERROR_TITLE = i18n.translate('xpack.alertingV2.externalSources.updateForbidden', {
  defaultMessage: "You don't have permission to edit an external source",
});

const FORBIDDEN_ERROR_MESSAGE = i18n.translate(
  'xpack.alertingV2.externalSources.updateForbiddenMessage',
  {
    defaultMessage:
      'Editing an external source requires the privilege {alertsPrivilege}. Contact your administrator for assistance.',
    values: { alertsPrivilege: ALERTS_PRIVILEGE_LABEL },
  }
);

const getErrorToastOptions = (error: Error) =>
  isHttpFetchError(error) && error.response?.status === 403
    ? { title: FORBIDDEN_ERROR_TITLE, toastMessage: FORBIDDEN_ERROR_MESSAGE }
    : { title: UPDATE_ERROR_TITLE };

export interface UpdateExternalSourceVariables {
  id: string;
  data: UpdateExternalSourceData;
}

/** Updates the metadata of an external source, keeping its connector, then refreshes the list. */
export const useUpdateExternalSource = () => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));
  const queryClient = useQueryClient();

  return useMutation<ExternalSourceResponse, Error, UpdateExternalSourceVariables>({
    mutationFn: ({ id, data }) =>
      http.patch<ExternalSourceResponse>(
        `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/${encodeURIComponent(id)}`,
        { body: JSON.stringify(data) }
      ),
    onSuccess: ({ metadata: { name } }) => {
      queryClient.invalidateQueries({ queryKey: externalSourceKeys.all });
      invalidateExternalSourcesContentList();
      toasts.addSuccess(
        i18n.translate('xpack.alertingV2.externalSources.updateSuccess', {
          defaultMessage: 'Updated external source "{name}"',
          values: { name },
        })
      );
    },
    onError: (error) => {
      toasts.addError(enrichHttpErrorMessage(error), getErrorToastOptions(error));
    },
  });
};
