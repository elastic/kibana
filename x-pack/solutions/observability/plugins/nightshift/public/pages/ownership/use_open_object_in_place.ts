/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useContext } from 'react';
import { useKibana } from '../../hooks/use_kibana';
import { ObjectFlyoutContext, type ObjectRef } from './object_navigation';

/**
 * Opens a team or service flyout on top of the current page, never moving to another page: in
 * the host's flyouts when it has them (the Teams, Services and wiki pages), and otherwise in a
 * flyout of its own (Investigations, Automations), loaded on first use.
 */
export const useOpenObjectInPlace = (): ((ref: ObjectRef) => void) => {
  const navigation = useContext(ObjectFlyoutContext);
  const services = useKibana().services;
  return useCallback(
    (ref: ObjectRef) => {
      if (navigation) {
        navigation.open(ref);
        return;
      }
      void import('./ownership_flyout_host').then(({ openOwnershipObject }) =>
        openOwnershipObject(ref, {
          coreStart: services,
          pluginsStart: services,
          focusedSignificantEventService: services.focusedSignificantEventService,
          isServerless: Boolean(services.isServerless),
        })
      );
    },
    [navigation, services]
  );
};
