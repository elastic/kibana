/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { useMutation, useQueryClient } from '@kbn/react-query';
import { getFormattedError } from '../../../common/errors';
import { useKibana } from '../../../hooks/use_kibana';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from '../../../data/investigations/use_fetch_investigations';
import { markInvestigationRequested } from '../../../data/investigations/requested_investigations_store';

const SUCCESS_TOAST_TITLE = i18n.translate(
  'xpack.nightshift.homepageV2.activeAlerts.startSuccessToastTitle',
  { defaultMessage: 'Investigation started' }
);

const ERROR_TOAST_TITLE = i18n.translate(
  'xpack.nightshift.homepageV2.activeAlerts.startErrorToastTitle',
  { defaultMessage: 'Failed to start investigation' }
);

/**
 * Starts an investigation of one alert, the same way the alerts UI does: an `alert` subject keyed
 * by the alert's uuid. An open investigation that already holds the alert is continued.
 */
export const useStartAlertInvestigation = () => {
  const { http, notifications, nightshiftInvestigations } = useKibana().services;
  const investigationsClient = nightshiftInvestigations?.investigationsClient;
  const queryClient = useQueryClient();
  /** Alert id → the investigation started for it in this page load. */
  const [startedInvestigations, setStartedInvestigations] = useState<Record<string, string>>({});

  const mutation = useMutation({
    mutationFn: async (alertId: string) => {
      if (!investigationsClient) {
        throw new Error('Nightshift investigations plugin is unavailable');
      }
      return investigationsClient.fetch('POST /internal/nightshift/investigations', {
        params: { body: { subject: { type: 'alert', ids: [alertId] } } },
        // Leaving the page must not abort a start that is already in flight.
        signal: null,
      });
    },
    onSuccess: async ({ investigation_id: investigationId }, alertId) => {
      markInvestigationRequested(http.basePath.get(), investigationId);
      setStartedInvestigations((current) => ({ ...current, [alertId]: investigationId }));
      notifications.toasts.addSuccess({ title: SUCCESS_TOAST_TITLE });
      await queryClient.invalidateQueries({ queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY });
    },
    onError: (error: unknown) => {
      notifications.toasts.addError(getFormattedError(error), { title: ERROR_TOAST_TITLE });
    },
  });

  return {
    canStart: investigationsClient != null,
    startInvestigation: (alertId: string) => mutation.mutate(alertId),
    startingAlertId: mutation.isLoading ? mutation.variables : undefined,
    startedInvestigations,
  };
};
