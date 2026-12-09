/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { getTeamProvider, type OwnershipObjectRef } from '../../../../investigations/team_provider';

/**
 * Opens a team or service in its own flyout over the investigation, through the registered
 * provider. Without one it goes to the provider's page for it (the Teams or Services list with the
 * object open), and with neither it does nothing.
 */
export const useOpenOwnershipObject = () => {
  const {
    services: { application },
  } = useKibana<CoreStart>();
  return useCallback(
    (ref: OwnershipObjectRef) => {
      const provider = getTeamProvider();
      if (provider?.openObject) {
        provider.openObject(ref);
        return;
      }
      const url =
        ref.kind === 'team' ? provider?.getTeamUrl?.(ref.id) : provider?.getServiceUrl?.(ref.id);
      if (url) {
        void application.navigateToUrl(url);
      }
    },
    [application]
  );
};
