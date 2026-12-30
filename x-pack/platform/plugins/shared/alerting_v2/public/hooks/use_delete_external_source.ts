/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation, useQueryClient } from '@kbn/react-query';
import { CoreStart, useService } from '@kbn/core-di-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '../constants';
import { invalidateExternalSourcesContentList } from './invalidate_external_sources_content_list';
import { externalSourceKeys } from './query_key_factory';

/** Deletes an external source. Its connector is kept, as other flows may use it. */
export const deleteExternalSource = async (http: HttpStart, id: string): Promise<void> => {
  await http.delete(`${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/${encodeURIComponent(id)}`);
};

/** Deletes the external source with the given id, then refreshes the list. */
export const useDeleteExternalSource = () => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationFn: (id) => deleteExternalSource(http, id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: externalSourceKeys.all });
      invalidateExternalSourcesContentList();
      toasts.addSuccess(
        i18n.translate('xpack.alertingV2.externalSources.delete.success', {
          defaultMessage: 'External source deleted successfully',
        })
      );
    },
    onError: (error) => {
      toasts.addError(error, {
        title: i18n.translate('xpack.alertingV2.externalSources.delete.error', {
          defaultMessage: 'Failed to delete external source',
        }),
      });
    },
  });
};
