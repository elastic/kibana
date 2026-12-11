/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { useCallback, useMemo } from 'react';
import { useStableCallback } from '@kbn/react-hooks';
import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { ACTION_INSPECT_PANEL, EmbeddableRendererContext } from '@kbn/embeddable-plugin/public';
import type { QuickActionIds } from '@kbn/embeddable-plugin/public';
import type { EmbeddableComponentProps } from '@kbn/lens-plugin/public';
import {
  getRepresentativeQuery,
  EMPTY_KQL_QUERY,
  type LensXYOverlayProvidersConfig,
} from '@kbn/lens-common';
import type { LensProps } from './hooks/use_lens_props';
import { useLensExtraActions } from './hooks/use_lens_extra_actions';
import { resolveEsqlVariables } from './helpers/resolve_esql_variables';
import { ACTION_EXPLORE_IN_DISCOVER_TAB } from '../../common/constants';
import type { UnifiedMetricsGridProps } from '../../types';
import { useOnChartLoaded } from '../../context/chart_loaded_context';

const DEFAULT_QUICK_ACTION_VIEW: QuickActionIds = [
  ACTION_EXPLORE_IN_DISCOVER_TAB,
  ACTION_INSPECT_PANEL,
];

export type LensWrapperProps = {
  lensProps: LensProps;
  titleHighlight?: string | string[];
  onViewDetails?: () => void;
  onExploreInDiscoverTab?: UnifiedMetricsGridProps['actions']['openInNewTab'];
  exploreInDiscoverLabel?: string;
  syncTooltips?: boolean;
  syncCursor?: boolean;
  abortController: AbortController | undefined;
  disabledActions?: string[];
  extraDisabledActions?: string[];
  quickActionIds?: QuickActionIds;
  xyOverlayProviders?: LensXYOverlayProvidersConfig;
} & Pick<UnifiedMetricsGridProps, 'services' | 'onBrushEnd' | 'onFilter'>;

export const DEFAULT_DISABLED_ACTIONS = [
  'ACTION_CUSTOMIZE_PANEL',
  'ACTION_EXPORT_CSV',
  'ACTION_FILTERS_NOTIFICATION',
  'ACTION_ESQL_NOTIFICATION',
  'alertRule',
];
export function LensWrapper({
  lensProps,
  services,
  onBrushEnd,
  onFilter,
  abortController,
  titleHighlight,
  onViewDetails,
  onExploreInDiscoverTab,
  exploreInDiscoverLabel,
  syncTooltips,
  syncCursor,
  extraDisabledActions = [],
  quickActionIds,
  xyOverlayProviders,
}: LensWrapperProps) {
  const { euiTheme } = useEuiTheme();

  const { EmbeddableComponent } = services.lens;

  const chartCss = css`
    position: relative;
    height: 100%;

    & > div {
      position: absolute;
      height: 100%;
      width: 100%;
    }

    & .lnsExpressionRenderer {
      width: 100%;
      margin: auto;
      box-shadow: none;
    }

    & .echLegend .echLegendGridList {
      padding-right: ${euiTheme.size.s};
    }

    & > .euiLoadingChart {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
    }

    // Style mark elements (from EuiHighlight) in panel headers to match Discover's highlight colors
    & .embPanel__header mark,
    & [data-test-subj='embeddablePanelTitle'] mark {
      color: ${euiTheme.colors.textAccent};
      background-color: ${euiTheme.colors.backgroundLightAccent};
    }
  `;

  // ES|QL lives on the text-based datasource layers; the top-level slot only
  // carries a chart-scoped KQL/Lucene filter (legacy docs may still have an
  // aggregate copy there, used as fallback).
  const docQuery = useMemo(
    () => getRepresentativeQuery(lensProps.attributes) ?? EMPTY_KQL_QUERY,
    [lensProps.attributes]
  );

  const resolvedQuery = useMemo(
    () => resolveEsqlVariables(docQuery, lensProps.esqlVariables),
    [docQuery, lensProps.esqlVariables]
  );

  const handleExploreInDiscoverTab = useCallback(
    () =>
      onExploreInDiscoverTab?.({
        query: resolvedQuery,
        tabLabel: lensProps.attributes.title,
        timeRange: lensProps.timeRange,
        isApproximate: lensProps.isApproximate,
      }),
    [
      resolvedQuery,
      lensProps.attributes.title,
      lensProps.timeRange,
      lensProps.isApproximate,
      onExploreInDiscoverTab,
    ]
  );

  const extraActions = useLensExtraActions({
    copyToDashboard: services.lens.actions,
    viewDetails: onViewDetails ? { onClick: onViewDetails } : undefined,
    exploreInDiscoverTab: onExploreInDiscoverTab
      ? { onClick: handleExploreInDiscoverTab, displayName: exploreInDiscoverLabel }
      : undefined,
  });

  const disabledActions = [...DEFAULT_DISABLED_ACTIONS, ...extraDisabledActions];

  const onChartLoaded = useOnChartLoaded();
  // Lens keeps the first onLoad it receives, a stable callback always calls the latest onChartLoaded
  const onLoad = useStableCallback<NonNullable<EmbeddableComponentProps['onLoad']>>(
    (isLoading, adapters) => {
      const tables = Object.values(adapters?.tables?.tables ?? {});
      if (!isLoading && tables.some(({ rows }) => rows.length > 0)) {
        onChartLoaded?.();
      }
    }
  );

  // EmbeddableRendererContext is the only way to configure the visible quick-action row because
  // Lens does not expose a first-class prop for it (tracked in https://github.com/elastic/kibana/issues/236787).
  // Memoize the whole context value (not just `view`) so consumers of the context don't re-render
  // every time LensWrapper does — a fresh `{ quickActions: { view } }` literal each render would
  // defeat the inner memo.
  const embeddableRendererContextValue = useMemo(
    () => ({ quickActions: { view: quickActionIds ?? DEFAULT_QUICK_ACTION_VIEW } }),
    [quickActionIds]
  );

  return (
    <div css={chartCss}>
      <EmbeddableRendererContext.Provider value={embeddableRendererContextValue}>
        <EmbeddableComponent
          {...lensProps}
          title={lensProps.attributes.title}
          titleHighlight={titleHighlight}
          extraActions={extraActions}
          abortController={abortController}
          disabledActions={disabledActions}
          withDefaultActions
          onBrushEnd={onBrushEnd}
          onFilter={onFilter}
          onLoad={onLoad}
          syncTooltips={syncTooltips}
          syncCursor={syncCursor}
          xyOverlayProviders={xyOverlayProviders}
        />
      </EmbeddableRendererContext.Provider>
    </div>
  );
}
