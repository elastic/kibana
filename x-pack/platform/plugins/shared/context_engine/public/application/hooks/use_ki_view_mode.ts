/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useSearchParams } from '@kbn/shared-ux-router';
import type { KiViewMode } from '../components/ki/ki_view_mode_toggle';
import { KI_GRAPH_VIEW_MODE, KI_VIEW_MODE_QUERY_PARAM } from '../paths';

interface UseKiViewModeResult {
  viewMode: KiViewMode;
  setViewMode: (viewMode: KiViewMode) => void;
}

/** List / Graph mode of the Knowledge documents tab, kept in `?mode=graph`. A switch is a history push, so the editor's unsaved changes prompt guards it. */
export const useKiViewMode = (): UseKiViewModeResult => {
  const [searchParams, setSearchParams] = useSearchParams();

  const viewMode: KiViewMode =
    searchParams.get(KI_VIEW_MODE_QUERY_PARAM) === KI_GRAPH_VIEW_MODE ? 'graph' : 'list';

  // A fresh query: the selected document (`?doc=`) is dropped on every switch.
  const setViewMode = (nextMode: KiViewMode) =>
    setSearchParams(nextMode === 'graph' ? { [KI_VIEW_MODE_QUERY_PARAM]: KI_GRAPH_VIEW_MODE } : {});

  return { viewMode, setViewMode };
};
