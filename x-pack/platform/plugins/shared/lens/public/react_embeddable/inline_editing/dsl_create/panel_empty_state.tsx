/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { ReactExpressionRendererType } from '@kbn/expressions-plugin/public';
import type { DatasourceMap, TypedLensSerializedState, VisualizationMap } from '@kbn/lens-common';
import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import type { StarterConfig } from './starter_configs';
import { buildStarterConfigs } from './starter_configs';
import { DslCreateEmptyState } from './dsl_create_empty_state';

export interface DslCreatePanelServices {
  dataViews: DataViewsContract;
  ExpressionRenderer: ReactExpressionRendererType;
  visualizationMap: VisualizationMap;
  datasourceMap: DatasourceMap;
}

interface DslCreatePanelEmptyStateProps extends DslCreatePanelServices {
  onSelect: (attributes: TypedLensSerializedState['attributes']) => void;
}

/**
 * Empty state of a new DSL panel, shown until the editor configures the chart.
 * Offers starter charts when the default data view has a time field.
 */
export const DslCreatePanelEmptyState = ({
  dataViews,
  onSelect,
  ...services
}: DslCreatePanelEmptyStateProps) => {
  const [starterConfigs, setStarterConfigs] = useState<StarterConfig[] | undefined>();

  useEffect(() => {
    let isCancelled = false;
    dataViews
      .getDefaultDataView()
      .then((dataView) => buildStarterConfigs(dataViews, dataView ?? undefined))
      // any failure falls back to the placeholder, the editor is still usable
      .catch(() => [] as StarterConfig[])
      .then((configs) => !isCancelled && setStarterConfigs(configs));
    return () => {
      isCancelled = true;
    };
  }, [dataViews]);

  if (!starterConfigs) {
    return <EuiLoadingSpinner size="l" />;
  }

  return (
    <DslCreateEmptyState
      {...services}
      dataViews={dataViews}
      starterConfigs={starterConfigs}
      onSelect={({ attributes }) => onSelect(attributes)}
    />
  );
};
