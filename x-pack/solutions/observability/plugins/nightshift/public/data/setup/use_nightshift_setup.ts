/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import type { NightshiftSetupState } from '@kbn/significant-events-plugin/common';
import { getFormattedError } from '../../common/errors';
import { isHttpClientError } from '../../common/http_error';
import {
  AUTOMATIONS_QUERY_KEY,
  NIGHTSHIFT_SETUP_QUERY_KEY,
  SOURCES_QUERY_KEY,
} from '../query_keys';
import { useSetUpNightshiftServiceAccount } from '../service_accounts/use_investigator_service_account';
import { useKibana } from '../../hooks/use_kibana';

const POLL_INTERVAL_MS = 3000;

const START_SETUP_MUTATION_KEY = ['nightshift.setup.start'] as const;
const ENSURE_AUTOMATION_MUTATION_KEY = ['nightshift.setup.ensureAutomation'] as const;

/**
 * Whether a start request is in flight anywhere. The enable prompt that sent it unmounts as soon
 * as the space is set up, so the checklist that replaces it cannot rely on its own mutation state.
 */
export const useIsNightshiftSetupStarting = (): boolean => {
  // Call both hooks on every render; `||` would skip the second one.
  const startingSetup = useIsMutating({ mutationKey: START_SETUP_MUTATION_KEY });
  const ensuringAutomation = useIsMutating({ mutationKey: ENSURE_AUTOMATION_MUTATION_KEY });
  return startingSetup + ensuringAutomation > 0;
};

/** The progress of the automatic setup, polled while it runs, so it follows a run to its end. */
export const useNightshiftSetupState = ({ enabled }: { enabled: boolean }) => {
  const { significantEvents } = useKibana().services;

  return useQuery<NightshiftSetupState, Error>({
    queryKey: NIGHTSHIFT_SETUP_QUERY_KEY,
    enabled,
    queryFn: ({ signal }) =>
      significantEvents.significantEventsRepositoryClient.fetch(
        'GET /internal/significant_events/nightshift_setup',
        { signal: signal ?? null }
      ),
    refetchInterval: (state) => (state?.status === 'running' ? POLL_INTERVAL_MS : false),
    retry: (failureCount, error) => !isHttpClientError(error) && failureCount < 3,
  });
};

/** Starts the server-side source discovery and knowledge indicator generation. Idempotent. */
export const useStartNightshiftSetup = () => {
  const { significantEvents, notifications } = useKibana().services;
  const queryClient = useQueryClient();

  return useMutation<NightshiftSetupState, Error, void>({
    mutationKey: START_SETUP_MUTATION_KEY,
    mutationFn: () =>
      significantEvents.significantEventsRepositoryClient.fetch(
        'POST /internal/significant_events/nightshift_setup/_start',
        { signal: null }
      ),
    onSuccess: (state) => {
      queryClient.setQueryData(NIGHTSHIFT_SETUP_QUERY_KEY, state);
    },
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.homepageV2.setup.startErrorToastTitle', {
          defaultMessage: 'Could not start the automatic setup',
        }),
      });
    },
    // The sources the run adds show up while it goes on.
    onSettled: () => queryClient.invalidateQueries({ queryKey: SOURCES_QUERY_KEY }),
  });
};

/**
 * Adds the automation that investigates high and critical significant events, unless the space
 * has one that does.
 */
export const useEnsureDefaultAutomation = () => {
  const { nightshiftInvestigations, notifications } = useKibana().services;
  const queryClient = useQueryClient();
  const investigationsClient = nightshiftInvestigations?.investigationsClient;

  return useMutation<{ created: boolean; automationId: string }, Error, void>({
    mutationKey: ENSURE_AUTOMATION_MUTATION_KEY,
    mutationFn: async () => {
      if (!investigationsClient) {
        throw new Error('Nightshift investigations plugin is unavailable');
      }
      return investigationsClient.fetch(
        'POST /internal/nightshift/automations/_ensure_default_significant_events',
        { signal: null }
      );
    },
    onError: (error) => {
      notifications.toasts.addError(getFormattedError(error), {
        title: i18n.translate('xpack.nightshift.homepageV2.setup.automationErrorToastTitle', {
          defaultMessage: 'Could not create the significant events automation',
        }),
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: AUTOMATIONS_QUERY_KEY }),
  });
};

/**
 * "Enable Nightshift" in one click: binds the space to its service accounts and installs the
 * investigation agent, then, in parallel, starts the server-side setup and adds the default
 * automation. Each part reports its own failure, and a click on a space that is already set up
 * only fills in what is missing. `onEnabled` runs as soon as the space is enabled, while the rest
 * goes on in the background.
 */
export const useEnableNightshift = () => {
  const setUpServiceAccount = useSetUpNightshiftServiceAccount();
  const startSetup = useStartNightshiftSetup();
  const ensureAutomation = useEnsureDefaultAutomation();

  return {
    enable: async ({ onEnabled }: { onEnabled?: () => void } = {}): Promise<void> => {
      try {
        await setUpServiceAccount.mutateAsync();
      } catch {
        // The mutation already showed why; nothing else can work without the account.
        return;
      }
      onEnabled?.();
      await Promise.allSettled([startSetup.mutateAsync(), ensureAutomation.mutateAsync()]);
    },
    /** Starts only the automatic part, for a space that is enabled but was never set up. */
    runAutomaticSetup: async (): Promise<void> => {
      await Promise.allSettled([startSetup.mutateAsync(), ensureAutomation.mutateAsync()]);
    },
    isEnabling: setUpServiceAccount.isLoading,
  };
};
