/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import useObservable from 'react-use/lib/useObservable';
import useAsyncFn from 'react-use/lib/useAsyncFn';
import { i18n } from '@kbn/i18n';
import { OBSERVABILITY_NIGHTSHIFT_FALLBACK_TEAM } from '@kbn/management-settings-ids';
import { useKibana } from './use_kibana';
import { getFormattedError } from '../common/errors';

export interface UseFallbackTeamResult {
  /** The fallback team's slug; empty when none is set. */
  fallbackTeam: string;
  isSaving: boolean;
  setFallbackTeam: (slug: string) => Promise<void>;
}

/**
 * The space's fallback team, kept as an advanced setting like developer mode: it takes an
 * investigation whose alerted service has no confirmed owner. Empty means nobody does.
 */
export const useFallbackTeam = (): UseFallbackTeamResult => {
  const { notifications, settings } = useKibana().services;
  const settingsClient = settings.client;
  const fallbackTeam$ = useMemo(
    () => settingsClient.get$<string>(OBSERVABILITY_NIGHTSHIFT_FALLBACK_TEAM, ''),
    [settingsClient]
  );
  const fallbackTeam = useObservable(
    fallbackTeam$,
    settingsClient.get<string>(OBSERVABILITY_NIGHTSHIFT_FALLBACK_TEAM, '')
  );

  const [{ loading: isSaving }, setFallbackTeam] = useAsyncFn(
    async (slug: string): Promise<void> => {
      try {
        const saved = slug
          ? await settingsClient.set(OBSERVABILITY_NIGHTSHIFT_FALLBACK_TEAM, slug)
          : await settingsClient.remove(OBSERVABILITY_NIGHTSHIFT_FALLBACK_TEAM);
        if (!saved) {
          throw new Error(
            i18n.translate('xpack.nightshift.settings.fallbackTeamSaveFailedMessage', {
              defaultMessage: 'The fallback team could not be saved.',
            })
          );
        }
      } catch (error) {
        notifications.toasts.addDanger({
          title: i18n.translate('xpack.nightshift.settings.fallbackTeamSaveFailedTitle', {
            defaultMessage: 'Unable to change the fallback team',
          }),
          text: getFormattedError(error).message,
        });
      }
    },
    [notifications.toasts, settingsClient]
  );

  return { fallbackTeam: fallbackTeam ?? '', isSaving, setFallbackTeam };
};
