/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLoadingSpinner } from '@elastic/eui';
import React, { Suspense } from 'react';
import type { DiscoveryGraphProps } from './discovery_graph';

// The graph pulls in React Flow, so it loads only when the Graph view is opened.
const DiscoveryGraph = React.lazy(() =>
  import('./discovery_graph').then(({ DiscoveryGraph: Graph }) => ({ default: Graph }))
);

export const DiscoveryGraphLazy = (props: DiscoveryGraphProps): React.ReactElement => (
  <Suspense
    fallback={<EuiLoadingSpinner size="m" data-test-subj="contextDiscoveryGraphPanelLoading" />}
  >
    <DiscoveryGraph {...props} />
  </Suspense>
);
