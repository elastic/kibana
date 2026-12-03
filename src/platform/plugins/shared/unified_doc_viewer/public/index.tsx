/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { withSuspense } from '@kbn/shared-ux-utility';
import { EuiDelayRender, EuiSkeletonText } from '@elastic/eui';
import type { JsonCodeEditorProps } from './components';
import { UnifiedDocViewerPublicPlugin } from './plugin';

export type { UnifiedDocViewerSetup, UnifiedDocViewerStart } from './plugin';

const LazyJsonCodeEditor = React.lazy(
  () => import('./components/json_code_editor/json_code_editor')
);

export const JsonCodeEditor = withSuspense<JsonCodeEditorProps>(
  LazyJsonCodeEditor,
  <EuiDelayRender delay={300}>
    <EuiSkeletonText />
  </EuiDelayRender>
);

export { useEsDocSearch, buildSearchBody } from './hooks';
export { UnifiedDocViewer } from './components/lazy_doc_viewer';
export type { UnifiedDocViewerFlyoutProps } from './components/doc_viewer_flyout/doc_viewer_flyout';
export { UnifiedDocViewerFlyout } from './components/lazy_doc_viewer_flyout';
export { useDocViewerFlyoutId } from './components/doc_viewer_flyout/doc_viewer_flyout_id_context';
export { ContentFrameworkSection } from './components/content_framework/lazy_content_framework_section';

export type {
  LogsOverviewProps as UnifiedDocViewerLogsOverviewProps,
  LogsOverviewApi as UnifiedDocViewerLogsOverviewApi,
} from './components/doc_viewer_logs_overview/logs_overview';
export { UnifiedDocViewerLogsOverview } from './components/lazy_doc_viewer_logs_overview';

export { UnifiedDocViewerObservabilityTracesOverview } from './components/observability/traces/doc_viewer_overview/lazy_doc_viewer_obs_traces_overview';
export { useSpanFlyoutData } from './components/observability/traces/components/full_screen_waterfall/waterfall_flyout/span_flyout/use_span_flyout_data';
export { useAdhocDataView } from './components/observability/traces/components/full_screen_waterfall/hooks/use_adhoc_data_view';
export { FlyoutHistoryKeyContext } from './components/doc_viewer_flyout/flyout_history_key_context';
export { UnifiedDocViewerObservabilityTracesGenAi } from './components/observability/traces/doc_viewer_genai/lazy_doc_viewer_obs_traces_genai';
export { UnifiedDocViewerObservabilityGenericOverview } from './components/observability/generic/doc_viewer_overview/lazy_doc_viewer_obs_generic_overview';
export { UnifiedDocViewerObservabilityAttributesOverview } from './components/observability/attributes/doc_viewer_attributes_overview/lazy_doc_viewer_obs_attributes_overview';
export { UnifiedDocViewerObservabilityTraceDocFlyout } from './components/observability/traces/components/full_screen_waterfall/waterfall_flyout/lazy_trace_doc_flyout';
export type { TraceDocFlyoutProps as UnifiedDocViewerObservabilityTraceDocFlyoutProps } from './components/observability/traces/components/full_screen_waterfall/waterfall_flyout/trace_doc_flyout';
export type { TraceDocFlyoutType as UnifiedDocViewerObservabilityTracesDocumentType } from './components/observability/traces/components/full_screen_waterfall/waterfall_flyout/trace_doc_flyout';
export { TRACES_DOC_VIEWER_EBT_ELEMENTS } from './components/observability/traces/ebt_constants';

export const plugin = () => new UnifiedDocViewerPublicPlugin();
