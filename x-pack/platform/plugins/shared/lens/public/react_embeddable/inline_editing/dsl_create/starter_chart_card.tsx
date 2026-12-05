/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiLoadingChart,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiShadow,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ReactExpressionRendererType } from '@kbn/expressions-plugin/public';
import type { DatasourceMap, VisualizationMap } from '@kbn/lens-common';
import type { DataViewsContract } from '@kbn/data-views-plugin/public';
import type { StarterConfig } from './starter_configs';
import type { StarterPreview } from './starter_preview';
import { buildStarterPreview, SAMPLE_DATA_VARIABLE } from './starter_preview';

interface StarterChartCardProps {
  config: StarterConfig;
  ExpressionRenderer: ReactExpressionRendererType;
  visualizationMap: VisualizationMap;
  datasourceMap: DatasourceMap;
  dataViews: DataViewsContract;
  onSelect: (config: StarterConfig) => void;
}

export const StarterChartCard = ({
  config,
  ExpressionRenderer,
  visualizationMap,
  datasourceMap,
  dataViews,
  onSelect,
}: StarterChartCardProps) => {
  const { euiTheme } = useEuiTheme();
  const hoverShadow = useEuiShadow('m');
  const [preview, setPreview] = useState<StarterPreview | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isCancelled = false;
    buildStarterPreview({
      chartId: config.id,
      attributes: config.attributes,
      visualizationMap,
      datasourceMap,
      dataViews,
    })
      .then((result) => {
        if (isCancelled) return;
        setPreview(result);
        if (!result) setError(PREVIEW_UNAVAILABLE);
      })
      .catch((e) => {
        if (isCancelled) return;
        // eslint-disable-next-line no-console
        console.error(e);
        setError(e instanceof Error ? e.message : PREVIEW_UNAVAILABLE);
      })
      .finally(() => !isCancelled && setIsLoading(false));
    return () => {
      isCancelled = true;
    };
  }, [config.id, config.attributes, visualizationMap, datasourceMap, dataViews]);

  const chart = preview ? (
    <ExpressionRenderer
      expression={preview.expression}
      variables={{ [SAMPLE_DATA_VARIABLE]: preview.data }}
      renderMode="preview"
      interactive={false}
      padding="xs"
      renderError={(message) => (
        <EuiText size="xs" color="danger">
          {message ?? error}
        </EuiText>
      )}
    />
  ) : isLoading ? (
    <EuiLoadingChart size="l" />
  ) : (
    <EuiText size="xs" color="danger">
      {error}
    </EuiText>
  );

  return (
    <EuiPanel
      data-test-subj={`lnsDslCreateCard-${config.id}`}
      hasBorder
      paddingSize="s"
      css={css`
        /* plain flex column: the chart takes the height the label leaves */
        position: relative;
        block-size: 100%;
        min-block-size: 0;
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.s};
        overflow: hidden;
        /* interactive EuiCard styling, without its translate on hover */
        transition: box-shadow ${euiTheme.animation.normal} ${euiTheme.animation.resistance};
        &:hover {
          ${hoverShadow}
        }
        &:has(button:focus-visible) {
          outline: ${euiTheme.focus.width} solid currentColor;
        }
      `}
    >
      {/* Chart section: takes the remaining height. The chart is a static preview, so every
          interaction (pointer, keyboard focus, tooltips) is blocked and the card handles clicks */}
      <div
        // `inert` is not in the React 17 typings, so it is set on the element directly
        ref={(element) => element?.setAttribute('inert', '')}
        aria-hidden="true"
        css={css`
          flex: 1 1 0;
          min-block-size: 0;
          position: relative;
          pointer-events: none;
          border: ${euiTheme.border.thin};
          border-radius: ${euiTheme.border.radius.control};
          background-color: ${euiTheme.colors.backgroundBasePlain};
          overflow: hidden;
        `}
      >
        {/* Absolutely filled so the chart always gets a definite width and height */}
        <div
          css={css`
            position: absolute;
            inset: 0;
            display: flex;
            align-items: center;
            justify-content: center;
          `}
        >
          {chart}
        </div>
      </div>
      {/* Label section: only as tall as its content */}
      <div
        css={css`
          flex: none;
        `}
      >
        <EuiTitle size="xs">
          <h3 css={{ textAlign: 'center' }}>{config.description}</h3>
        </EuiTitle>
      </div>
      {/* Click target covering the whole card, kept out of the layout above */}
      <button
        type="button"
        aria-label={config.title}
        onClick={() => onSelect(config)}
        css={css`
          position: absolute;
          inset: 0;
          padding: 0;
          border: 0;
          background: transparent;
          cursor: pointer;
          &:focus {
            outline: none;
          }
        `}
      />
    </EuiPanel>
  );
};

const PREVIEW_UNAVAILABLE = i18n.translate('xpack.lens.dslCreate.previewUnavailable', {
  defaultMessage: 'Preview unavailable',
});
