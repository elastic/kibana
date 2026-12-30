/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import useObservable from 'react-use/lib/useObservable';
import { GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY } from '@kbn/management-settings-ids';
import { useKibana } from '../../hooks/use_kibana';

const getDismissedStorageKey = (basePath: string): string =>
  `nightshift.defaultConnectorOnlyBanner.dismissed:${basePath || 'default'}`;

/** Shows a dismissible error while "Default connector only" blocks the models Nightshift runs on. */
export const useDefaultConnectorOnlyBanner = (): { isVisible: boolean; dismiss: () => void } => {
  const { http, settings } = useKibana().services;
  const settingsClient = settings.client;
  const defaultConnectorOnly$ = useMemo(
    () => settingsClient.get$<boolean>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY, false),
    [settingsClient]
  );
  const isDefaultConnectorOnly = useObservable(
    defaultConnectorOnly$,
    settingsClient.get<boolean>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY, false)
  );
  const [isDismissed = false, setIsDismissed] = useLocalStorage<boolean>(
    getDismissedStorageKey(http.basePath.get()),
    false
  );
  const dismiss = useCallback(() => setIsDismissed(true), [setIsDismissed]);

  return { isVisible: isDefaultConnectorOnly && !isDismissed, dismiss };
};
