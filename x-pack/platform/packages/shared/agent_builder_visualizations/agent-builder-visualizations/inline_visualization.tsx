/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useMemo } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { TimeRange } from '@kbn/es-query';
import type { InlineRenderCallbacks } from '@kbn/agent-builder-browser/attachments';
import {
  toQueryList,
  type VisualizationContext,
  type VisualizationRenderer,
} from '@kbn/agent-builder-visualizations-common';
import type { VisualizationServices } from './services';
import { getSearchContext } from './shared/get_search_context';

const LazyVisualizeLens = React.lazy(() =>
  import('./visualize_lens').then((m) => ({ default: m.VisualizeLens }))
);

const LazyVisualizeVega = React.lazy(() =>
  import('./visualize_vega').then((m) => ({ default: m.VisualizeVega }))
);

const LazyEmbeddablePreview = React.lazy(() =>
  import('./embeddable_preview').then((m) => ({ default: m.EmbeddablePreview }))
);

const LazyVisualizeCustomContent = React.lazy(() =>
  import('./visualize_custom_content').then((m) => ({ default: m.VisualizeCustomContent }))
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface InlineVisualizationProps {
  services: VisualizationServices;
  /** Absent on attachments predating the discriminator, which are Lens. */
  renderer?: VisualizationRenderer;
  /**
   * A Lens config, a Vega spec under `spec`, a custom content template under `template`, or a
   * panel type and config under `type` and `config`.
   */
  visualization: Record<string, unknown>;
  /**
   * ES|QL backing the payload. Only the custom content renderer fetches its own data, and it may
   * have several queries; attachments saved before that hold a single string.
   */
  esql?: string | readonly string[];
  timeRange?: TimeRange;
  /** The dashboard query and filters a copied panel was shown with. */
  context?: VisualizationContext;
  registerActionButtons?: InlineRenderCallbacks['registerActionButtons'];
}

/**
 * Renders a stored visualization payload with the renderer selected by
 * `renderer`, lazily loading the underlying component and sharing the
 * `Suspense` loading boilerplate between renderers.
 */
export const InlineVisualization = ({
  services,
  renderer,
  visualization,
  esql,
  timeRange,
  context,
  registerActionButtons,
}: InlineVisualizationProps) => {
  // Attachments saved before custom content could have several queries hold a single string.
  const esqlQueries = useMemo(() => toQueryList(esql), [esql]);
  const searchContext = useMemo(() => getSearchContext(context), [context]);

  const renderVisualization = () => {
    switch (renderer) {
      case 'vega':
        return (
          <LazyVisualizeVega
            services={services}
            visualization={visualization}
            timeRange={timeRange}
            searchContext={searchContext}
            registerActionButtons={registerActionButtons}
          />
        );
      case 'embeddable': {
        const { type, config } = visualization;
        return typeof type === 'string' && isRecord(config) ? (
          <LazyEmbeddablePreview
            services={services}
            type={type}
            config={config}
            timeRange={timeRange}
            searchContext={searchContext}
            registerActionButtons={registerActionButtons}
          />
        ) : null;
      }
      case 'custom_content':
        return (
          <LazyVisualizeCustomContent
            services={services}
            visualization={visualization}
            esqlQueries={esqlQueries}
            timeRange={timeRange}
            searchContext={searchContext}
            isLinkedCopy={Boolean(context?.dashboard_attachment_id)}
            registerActionButtons={registerActionButtons}
          />
        );
      default:
        return (
          <LazyVisualizeLens
            services={services}
            lensConfig={visualization}
            timeRange={timeRange}
            searchContext={searchContext}
            registerActionButtons={registerActionButtons}
          />
        );
    }
  };

  return <Suspense fallback={<EuiLoadingSpinner />}>{renderVisualization()}</Suspense>;
};
