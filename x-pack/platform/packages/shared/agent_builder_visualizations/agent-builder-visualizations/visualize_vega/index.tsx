/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BehaviorSubject } from 'rxjs';
import { i18n } from '@kbn/i18n';
import type { TimeRange } from '@kbn/es-query';
import { EmbeddableRenderer } from '@kbn/embeddable-plugin/public';
import { VISUALIZE_EMBEDDABLE_TYPE } from '@kbn/visualizations-common';
import {
  ActionButtonType,
  type ActionButton,
  type InlineRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';
import {
  SavedObjectSaveModalDashboard,
  type SaveModalDashboardProps,
} from '@kbn/presentation-util-plugin/public';
import {
  buildVegaSavedVis,
  normalizeVegaConfig,
  type VegaConfig,
} from '@kbn/agent-builder-visualizations-common';
import type { VisualizationServices } from '../services';
import type { SearchContext } from '../shared/get_search_context';
import { useSearchContextSubjects } from '../shared/use_search_context_subjects';
import { useVisPreviewUnifiedSearch } from '../shared/use_vis_preview_unified_search';
import { VisualizationPreviewShell } from '../shared/visualization_preview_shell';

const saveButtonLabel = i18n.translate('xpack.agentBuilder.visualization.vega.saveToDashboard', {
  defaultMessage: 'Save to dashboard',
});

const dashboardWriteControlsDisabledReason = i18n.translate(
  'xpack.agentBuilder.visualization.vega.dashboardWriteControlsDisabledReason',
  {
    defaultMessage: 'You need dashboard write permissions to save visualizations to a dashboard.',
  }
);

const saveModalObjectType = i18n.translate('xpack.agentBuilder.visualization.vega.objectType', {
  defaultMessage: 'Visualization',
});

/**
 * Render a custom Vega/Vega-Lite spec inline as a by-value visualize
 * embeddable — the same renderer Kibana uses for Vega panels on dashboards.
 * The spec is passed by value, so nothing is persisted as a saved object until
 * the user explicitly saves it to a dashboard.
 *
 * The time range is published from the parent API (rather than baked into the
 * child's serialized `time_range`) so the unified SearchBar date picker can
 * re-drive the embeddable's fetch — a local child time range would otherwise
 * take precedence over the picker.
 */
export function VisualizeVega({
  services,
  visualization,
  timeRange,
  searchContext,
  registerActionButtons,
}: {
  services: VisualizationServices;
  visualization: Record<string, unknown>;
  timeRange?: TimeRange;
  searchContext?: SearchContext;
  registerActionButtons?: InlineRenderCallbacks['registerActionButtons'];
}) {
  const vegaConfig = useMemo<VegaConfig>(
    () => normalizeVegaConfig(visualization) ?? { spec: '' },
    [visualization]
  );
  const { application, unifiedSearch, embeddable } = services;
  const canWriteDashboards = application?.capabilities.dashboard_v2?.showWriteControls === true;

  const { searchBarProps, effectiveTimeRange } = useVisPreviewUnifiedSearch({ timeRange });

  const timeRange$ = useMemo(
    () => new BehaviorSubject<TimeRange | undefined>(effectiveTimeRange),
    // Created once; subsequent picker changes are pushed via the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  useEffect(() => {
    timeRange$.next(effectiveTimeRange);
  }, [effectiveTimeRange, timeRange$]);

  // Complete the subject on unmount so it does not retain subscribers.
  useEffect(() => () => timeRange$.complete(), [timeRange$]);

  const { query$, filters$ } = useSearchContextSubjects(searchContext);

  const getParentApi = useCallback(
    () => ({
      timeRange$,
      query$,
      filters$,
      getSerializedStateForChild: () => ({ savedVis: buildVegaSavedVis(vegaConfig) }),
    }),
    [vegaConfig, timeRange$, query$, filters$]
  );

  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const openSaveModal = useCallback(() => {
    if (canWriteDashboards) {
      setIsSaveModalOpen(true);
    }
  }, [canWriteDashboards]);
  const closeSaveModal = useCallback(() => setIsSaveModalOpen(false), []);

  const onSaveToDashboard = useCallback<SaveModalDashboardProps['onSave']>(
    async ({ dashboardId, newTitle, newDescription }) => {
      setIsSaveModalOpen(false);
      // Intentionally omit `time_range`: the saved panel should follow the
      // dashboard's global time range, not the preview range from the local
      // date picker. A per-panel time range would pin the panel and ignore the
      // dashboard picker.
      const serializedState = {
        savedVis: buildVegaSavedVis({
          ...vegaConfig,
          title: newTitle,
          description: newDescription,
        }),
        title: newTitle,
        description: newDescription,
      };

      await embeddable.getStateTransfer().navigateToWithEmbeddablePackages('dashboards', {
        state: [{ type: VISUALIZE_EMBEDDABLE_TYPE, serializedState }],
        path: dashboardId && dashboardId !== 'new' ? `#/view/${dashboardId}` : '#/create',
      });
    },
    [vegaConfig, embeddable]
  );

  const actionButtons = useMemo<ActionButton[]>(
    () => [
      {
        label: saveButtonLabel,
        icon: 'save',
        type: ActionButtonType.PRIMARY,
        disabled: !canWriteDashboards,
        disabledReason: canWriteDashboards ? undefined : dashboardWriteControlsDisabledReason,
        handler: openSaveModal,
      },
    ],
    [canWriteDashboards, openSaveModal]
  );

  return (
    <>
      <VisualizationPreviewShell
        unifiedSearch={unifiedSearch}
        searchBarProps={searchBarProps}
        actionButtons={actionButtons}
        registerActionButtons={registerActionButtons}
        dataTestSubj="agentBuilderVegaVisualization"
      >
        <EmbeddableRenderer
          type={VISUALIZE_EMBEDDABLE_TYPE}
          getParentApi={getParentApi}
          hidePanelChrome
        />
      </VisualizationPreviewShell>

      {isSaveModalOpen && (
        <SavedObjectSaveModalDashboard
          objectType={saveModalObjectType}
          documentInfo={{ title: '' }}
          canSaveByReference={false}
          onClose={closeSaveModal}
          onSave={onSaveToDashboard}
        />
      )}
    </>
  );
}
