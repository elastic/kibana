/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import { GUIDED_API_INGEST_PATH } from '../../common/constants';
import { getErrorMessage } from '../components/index_search/search_utils';
import { useHomeServices } from '../context';

/** Creates the guided API example index and loads its documents. */
export const useRunGuidedApiExample = () => {
  const { http, notifications } = useHomeServices();

  return useMutation({
    mutationFn: () => http.post(GUIDED_API_INGEST_PATH),
    onError: (error) => {
      notifications.toasts.addError(new Error(getErrorMessage(error)), {
        title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.runFailedTitle', {
          defaultMessage: "Couldn't run the example",
        }),
      });
    },
  });
};
