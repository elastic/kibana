/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/management-settings-ids';
import { useEffect, useState } from 'react';
import { useKibana } from './use_kibana';

/** Whether the Agent Builder experimental features setting of this space is on. */
export const useAgentBuilderExperimentalFeatures = (): boolean => {
  const {
    services: { settings },
  } = useKibana();
  const [isEnabled, setIsEnabled] = useState<boolean>(() =>
    settings.client.get<boolean>(AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID, false)
  );

  useEffect(() => {
    const subscription = settings.client
      .get$<boolean>(AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID, false)
      .subscribe(setIsEnabled);
    return () => subscription.unsubscribe();
  }, [settings]);

  return isEnabled;
};
