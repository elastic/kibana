/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiEmptyPrompt, EuiIllustration, useEuiTheme } from '@elastic/eui';
import { searchAnalytics } from '@elastic/eui-illustrations';
import { i18n } from '@kbn/i18n';
import type { ReactExpressionRendererType } from '@kbn/expressions-plugin/public';
import type { DatasourceMap, VisualizationMap } from '@kbn/lens-common';
import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import type { StarterConfig } from './starter_configs';
import { StarterChartCard } from './starter_chart_card';

interface DslCreateEmptyStateProps {
  /** Empty when the data view has no time field, the placeholder is shown instead */
  starterConfigs: StarterConfig[];
  ExpressionRenderer: ReactExpressionRendererType;
  visualizationMap: VisualizationMap;
  datasourceMap: DatasourceMap;
  dataViews: DataViewsContract;
  onSelect: (config: StarterConfig) => void;
}

export const DslCreateEmptyState = ({
  starterConfigs,
  ExpressionRenderer,
  visualizationMap,
  datasourceMap,
  dataViews,
  onSelect,
}: DslCreateEmptyStateProps) => {
  const { euiTheme } = useEuiTheme();
  if (!starterConfigs.length) {
    return (
      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          blockSize: '100%',
          inlineSize: '100%',
        }}
      >
        <EuiEmptyPrompt
          data-test-subj="lnsDslCreateEmptyPlaceholder"
          icon={
            <EuiIllustration
              type={searchAnalytics}
              alt=""
              fullWidth={false}
              css={{ inlineSize: euiTheme.base * 8 }}
            />
          }
          title={
            <h2>
              {i18n.translate('xpack.lens.dslCreate.placeholderTitle', {
                defaultMessage: 'Start building your visualization',
              })}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.lens.dslCreate.placeholderBody', {
                defaultMessage: 'Add fields in the editor and your chart will appear there',
              })}
            </p>
          }
        />
      </div>
    );
  }

  return (
    <div
      data-test-subj="lnsDslCreateStarterCharts"
      css={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gridTemplateRows: 'repeat(2, minmax(0, 1fr))',
        gap: euiTheme.size.s,
        padding: euiTheme.size.s,
        boxSizing: 'border-box',
        // fit the available panel space instead of overflowing it
        blockSize: '100%',
        inlineSize: '100%',
      }}
    >
      {starterConfigs.map((config) => (
        <StarterChartCard
          key={config.id}
          config={config}
          ExpressionRenderer={ExpressionRenderer}
          visualizationMap={visualizationMap}
          datasourceMap={datasourceMap}
          dataViews={dataViews}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
};
