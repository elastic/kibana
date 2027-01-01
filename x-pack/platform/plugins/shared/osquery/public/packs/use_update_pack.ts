/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { UseMutationOptions } from '@kbn/react-query';
import { useMutation, useQueryClient } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';

import { buildPath } from '@kbn/core-http-browser';
import { API_VERSIONS } from '../../common/constants';
import { useKibana } from '../common/lib/kibana';
import { PLUGIN_ID } from '../../common';
import { pagePathGetters } from '../common/page_paths';
import { PACKS_ID } from './constants';
import { useErrorToast } from '../common/hooks/use_error_toast';
import type { PackSavedObject, ClearableExecutionDefaults } from './types';
import type { SharedIntegrationWarning } from '../../common/api/packs/shared_integration_warning';
import { addSharedIntegrationWarningToasts } from './shared_integration_warning_toast';

interface UseUpdatePackProps {
  withRedirect?: boolean;
  options?: UseMutationOptions<
    { data: PackSavedObject; warnings?: SharedIntegrationWarning[] },
    { body: { message: string; error: string } },
    Omit<Partial<PackSavedObject>, 'min_osquery_version' | 'result_type' | 'platform'> &
      ClearableExecutionDefaults & { id: string }
  >;
}

export const useUpdatePack = ({ withRedirect, options }: UseUpdatePackProps) => {
  const queryClient = useQueryClient();
  const {
    application: { navigateToApp, getUrlForApp },
    http,
    notifications: { toasts },
    analytics,
    i18n: i18nStart,
    theme,
  } = useKibana().services;
  const startServices = useMemo(
    () => ({ analytics, i18n: i18nStart, theme }),
    [analytics, i18nStart, theme]
  );
  const setErrorToast = useErrorToast();

  return useMutation<
    { data: PackSavedObject; warnings?: SharedIntegrationWarning[] },
    { body: { message: string; error: string } },
    Omit<Partial<PackSavedObject>, 'min_osquery_version' | 'result_type' | 'platform'> &
      ClearableExecutionDefaults & { id: string }
  >(
    ({ id, ...payload }) =>
      http.put(buildPath('/api/osquery/packs/{id}', { id }), {
        version: API_VERSIONS.public.v1,
        body: JSON.stringify(payload),
      }),
    {
      onError: (error) => {
        setErrorToast(error, { title: error?.body?.error, toastMessage: error?.body?.message });
      },
      onSuccess: (response, { id, enabled }) => {
        queryClient.invalidateQueries([PACKS_ID]);
        // Also the single pack: usePack keeps previous data, so the edit page
        // would otherwise show pre-update queries until a hard reload.
        queryClient.invalidateQueries(['pack', { packId: id }]);
        if (withRedirect) {
          navigateToApp(PLUGIN_ID, { path: pagePathGetters.packs() });
        }

        toasts.addSuccess(
          i18n.translate('xpack.osquery.updatePack.successToastMessageText', {
            defaultMessage: 'Successfully updated "{packName}" pack',
            values: {
              packName: response?.data?.name ?? '',
            },
          })
        );
        // The server stores a pack with no policies disabled, even when it was sent enabled.
        if (enabled && response?.data?.enabled === false) {
          toasts.addWarning({
            title: i18n.translate('xpack.osquery.pack.deactivatedNoPoliciesToast.title', {
              defaultMessage: 'Pack "{packName}" was deactivated',
              values: { packName: response.data.name ?? '' },
            }),
            text: i18n.translate('xpack.osquery.pack.deactivatedNoPoliciesToast.text', {
              defaultMessage:
                'A pack needs at least one agent policy to be active. Assign a policy and enable it again from the packs list.',
            }),
          });
        }

        addSharedIntegrationWarningToasts({
          warnings: response?.warnings,
          packId: id,
          toasts,
          queryClient,
          getUrlForApp,
          navigateToApp,
          startServices,
        });
      },
      ...options,
    }
  );
};
