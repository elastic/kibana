/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { omit } from 'lodash';
import type { TimeRange } from '@kbn/es-query';
import { EmbeddableRenderer } from '@kbn/embeddable-plugin/public';
import { BehaviorSubject } from 'rxjs';
import { useSearchApi } from '@kbn/presentation-publishing';
import type { ActionButton, InlineRenderCallbacks } from '@kbn/agent-builder-browser/attachments';
import type { VisualizationServices } from '../services';
import type { SearchContext } from '../shared/get_search_context';
import { useVisPreviewUnifiedSearch } from '../shared/use_vis_preview_unified_search';
import { VisualizationPreviewShell } from '../shared/visualization_preview_shell';

const NO_ACTION_BUTTONS: ActionButton[] = [];

/**
 * Renders a copy of any Kibana panel, e.g. a map or an ML swimlane, read-only through its own
 * embeddable. The time range comes from the parent so the date picker re-drives the fetch.
 */
export function EmbeddablePreview({
  services,
  type,
  config,
  timeRange,
  searchContext,
  registerActionButtons,
}: {
  services: VisualizationServices;
  type: string;
  config: Record<string, unknown>;
  timeRange?: TimeRange;
  searchContext?: SearchContext;
  registerActionButtons?: InlineRenderCallbacks['registerActionButtons'];
}) {
  const { searchBarProps, effectiveTimeRange } = useVisPreviewUnifiedSearch({ timeRange });

  const searchApi = useSearchApi({ ...searchContext, timeRange: effectiveTimeRange });
  const esqlVariables$ = useMemo(
    () => new BehaviorSubject(searchContext?.esqlVariables),
    [searchContext]
  );

  const getParentApi = useCallback(() => {
    // A panel's own time range would override the chat date picker.
    const childState = omit(config, 'time_range');
    return { ...searchApi, esqlVariables$, getSerializedStateForChild: () => childState };
  }, [config, searchApi, esqlVariables$]);

  return (
    <VisualizationPreviewShell
      unifiedSearch={services.unifiedSearch}
      searchBarProps={searchBarProps}
      actionButtons={NO_ACTION_BUTTONS}
      registerActionButtons={registerActionButtons}
      dataTestSubj="agentBuilderEmbeddableVisualization"
    >
      <EmbeddableRenderer type={type} getParentApi={getParentApi} hidePanelChrome />
    </VisualizationPreviewShell>
  );
}
