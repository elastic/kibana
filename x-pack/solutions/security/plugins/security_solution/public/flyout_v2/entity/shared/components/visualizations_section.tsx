/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback } from 'react';
import { TableId } from '@kbn/securitysolution-data-table';
import { FLYOUT_STORAGE_KEYS } from '../../../document/main/constants/local_storage';
import { useExpandSection } from '../../../shared/hooks/use_expand_section';
import { ExpandableSection } from '../../../shared/components/expandable_section';
import { VISUALIZATION_SECTION_TEST_ID } from '../../../document/main/components/visualizations_section';
import { VISUALIZATION_SECTION_TITLE } from '../../../shared/constants/flyout_titles';
import { useShouldShowGraph } from '../hooks/use_should_show_graph';
import {
  EntityDetailsLeftPanelTab,
  type EntityDetailsPath,
} from '../../../shared/components/left_panel_header';
import type { GraphEntryPoint } from '../../../../common/lib/telemetry';
import type { EntityViewMode } from '../../../../../common/entity_analytics/entity_store/resolution_group';
import { EntityGraphPreviewContainer } from './entity_graph_preview_container';

const KEY = 'visualizations';

/**
 * Visualizations section in overview. It contains analyzer preview and session view preview.
 */
export const VisualizationsSection = memo(
  ({
    entityId,
    isPreviewMode,
    scopeId,
    openDetailsPanel,
    hideHeaderIcons = false,
    graphEntryPoint,
    mode,
  }: {
    entityId: string;
    isPreviewMode: boolean;
    scopeId: string;
    openDetailsPanel?: (path: EntityDetailsPath) => void;
    /** When true, hides the chevron icon in the graph preview header. Used by the v2 flyout. */
    hideHeaderIcons?: boolean;
    /** Where the entity flyout was opened from, reported by the graph preview telemetry. */
    graphEntryPoint?: GraphEntryPoint;
    /** The entity flyout's view mode, which the graph preview follows. */
    mode?: EntityViewMode;
  }) => {
    const expanded = useExpandSection({
      storageKey: FLYOUT_STORAGE_KEYS.OVERVIEW_TAB_EXPANDED_SECTIONS,
      title: KEY,
      defaultValue: false,
    });
    // Decide whether to show the graph preview or not
    const shouldShowGraph = useShouldShowGraph();
    const handleOpenGraphViewTab = useCallback(() => {
      openDetailsPanel?.({ tab: EntityDetailsLeftPanelTab.GRAPH_VIEW });
    }, [openDetailsPanel]);

    return (
      <>
        {shouldShowGraph && (
          <ExpandableSection
            expanded={expanded}
            title={VISUALIZATION_SECTION_TITLE}
            localStorageKey={FLYOUT_STORAGE_KEYS.OVERVIEW_TAB_EXPANDED_SECTIONS}
            sectionId={KEY}
            data-test-subj={VISUALIZATION_SECTION_TEST_ID}
          >
            <EntityGraphPreviewContainer
              entityId={entityId}
              scopeId={scopeId}
              entryPoint={graphEntryPoint}
              mode={mode}
              // header link + arrow only shown when navigation is wired up (onShowGraph set)
              showIcon={!isPreviewMode && openDetailsPanel != null && !hideHeaderIcons}
              onShowGraph={
                isPreviewMode || scopeId === TableId.rulePreview
                  ? undefined
                  : handleOpenGraphViewTab
              }
            />
          </ExpandableSection>
        )}
      </>
    );
  }
);

VisualizationsSection.displayName = 'VisualizationsSection';
