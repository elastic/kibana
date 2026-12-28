/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_ANALYTICS_OVERVIEW_GRAPH_FLAG } from '../../../../common/constants';
import { useKibana } from '../../../common/lib/kibana';
import { useShouldShowGraph } from '../../../flyout_v2/entity/shared/hooks/use_should_show_graph';

export const useCanOpenOverviewGraph = (): boolean => {
  const { featureFlags } = useKibana().services;
  const isEnabled = featureFlags.useBooleanValue(ENTITY_ANALYTICS_OVERVIEW_GRAPH_FLAG, false);
  const shouldShowGraph = useShouldShowGraph();
  return isEnabled && shouldShowGraph;
};
