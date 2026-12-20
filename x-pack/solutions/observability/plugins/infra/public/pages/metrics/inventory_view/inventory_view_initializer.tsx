/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import { useSourceContext } from '../../../containers/metrics_source';
import { InventoryViewsProvider, useInventoryViewsContext } from './hooks/use_inventory_views';

type Props = React.PropsWithChildren;

export const InventoryViewInitializer = ({ children }: Props): React.ReactElement => {
  const { source, isLoading } = useSourceContext();

  // Mounting the provider writes the default view ID to the URL.
  if (!source && isLoading) {
    return <EuiLoadingSpinner />;
  }

  return (
    <InventoryViewsProvider>
      <InitialView>{children}</InitialView>
    </InventoryViewsProvider>
  );
};

const InitialView = ({ children }: Props) => {
  const { currentView, isFetchingCurrentView } = useInventoryViewsContext();
  const [initialized, setInitialized] = useState(false);

  // Seed the waffle hooks once from the view and URL, then let them handle view switches.
  useEffect(() => {
    if (currentView || !isFetchingCurrentView) {
      setInitialized(true);
    }
  }, [currentView, isFetchingCurrentView]);

  return initialized ? <>{children}</> : <EuiLoadingSpinner />;
};
