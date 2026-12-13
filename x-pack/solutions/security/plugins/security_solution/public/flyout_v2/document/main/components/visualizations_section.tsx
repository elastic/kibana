/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import { EuiPanel, EuiTab, EuiTabs, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { DataTableRecord } from '@kbn/discover-utils';
import { useFlyoutApi } from '../../../use_flyout_api';
import type { CellActionRenderer } from '../../../shared/components/cell_actions';
import { FLYOUT_STORAGE_KEYS } from '../constants/local_storage';
import { useExpandSection } from '../../../shared/hooks/use_expand_section';
import { ExpandableSection } from '../../../shared/components/expandable_section';
import { PREFIX } from '../../../shared/test_ids';
import { AnalyzerPreviewContainer } from './analyzer_preview_container';
import { SessionPreviewContainer } from './session_preview_container';
import { GraphPreviewContainer } from './graph_preview_container';
import { useGraphPreview } from '../hooks/use_graph_preview';
import { useSessionViewConfig } from '../../tools/session_view/hooks/use_session_view_config';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { VISUALIZATION_SECTION_TITLE } from '../../../shared/constants/flyout_titles';
import { isRulePreviewDocument } from '../../../shared/utils/is_rule_preview_document';
import { useIsAnalyzerEnabled } from '../../../../detections/hooks/use_is_analyzer_enabled';
import { useLicense } from '../../../../common/hooks/use_license';

export const VISUALIZATION_SECTION_TEST_ID = `${PREFIX}Visualizations` as const;

const LOCAL_STORAGE_SECTION_KEY = 'visualizations';

export const VISUALIZATION_TABS_TEST_ID = `${VISUALIZATION_SECTION_TEST_ID}Tabs` as const;
export const VISUALIZATION_TAB_TEST_ID = (tabId: VisualizationTabId) =>
  `${VISUALIZATION_SECTION_TEST_ID}Tab-${tabId}` as const;

type VisualizationTabId = 'analyzer' | 'graph' | 'session';

const ANALYZER_TAB_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.document.visualizations.analyzerTabLabel',
  { defaultMessage: 'Analyzer' }
);
const GRAPH_TAB_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.document.visualizations.graphTabLabel',
  { defaultMessage: 'Graph view' }
);
const SESSION_TAB_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.document.visualizations.sessionTabLabel',
  { defaultMessage: 'Session viewer' }
);

export interface VisualizationsSectionProps {
  /**
   * Document to display in the overview tab
   */
  hit: DataTableRecord;
  /**
   * Optional prop to pass cell action renderer to the analyzer graph.
   */
  renderCellActions: CellActionRenderer;
  /**
   * Callback invoked after alert mutations to refresh parent flyout content.
   */
  onAlertUpdated: () => void;
}

/**
 * Third section of the overview tab in details flyout.
 * It contains the analyzer, graph and session view previews, one per tab. A tab is disabled when
 * its visualization has nothing to show for the document.
 */
export const VisualizationsSection = memo(
  ({ hit, renderCellActions, onAlertUpdated }: VisualizationsSectionProps) => {
    const { openAnalyzer, openSessionView, openDocumentGraph } = useFlyoutApi();
    const sessionViewConfig = useSessionViewConfig(hit);
    const { hasGraphData } = useGraphPreview({ hit });
    const isRulePreview = useMemo(() => isRulePreviewDocument(hit), [hit]);
    const { euiTheme } = useEuiTheme();
    const isAnalyzerEnabled = useIsAnalyzerEnabled(hit);
    const isEnterprisePlus = useLicense().isEnterprise();
    const isSessionViewEnabled = Boolean(sessionViewConfig) && isEnterprisePlus;

    const tabs = useMemo(
      () => [
        { id: 'analyzer' as const, label: ANALYZER_TAB_LABEL, disabled: !isAnalyzerEnabled },
        { id: 'graph' as const, label: GRAPH_TAB_LABEL, disabled: !hasGraphData },
        { id: 'session' as const, label: SESSION_TAB_LABEL, disabled: !isSessionViewEnabled },
      ],
      [isAnalyzerEnabled, hasGraphData, isSessionViewEnabled]
    );

    // The user's pick, unless that tab has since been disabled: then the first usable one, or the
    // analyzer (which explains why it is unavailable) when none is.
    const [pickedTabId, setPickedTabId] = useState<VisualizationTabId>('analyzer');
    const selectedTabId = useMemo(() => {
      const picked = tabs.find(({ id }) => id === pickedTabId);
      if (picked && !picked.disabled) {
        return picked.id;
      }
      return tabs.find(({ disabled }) => !disabled)?.id ?? 'analyzer';
    }, [tabs, pickedTabId]);

    const expanded = useExpandSection({
      storageKey: FLYOUT_STORAGE_KEYS.OVERVIEW_TAB_EXPANDED_SECTIONS,
      title: LOCAL_STORAGE_SECTION_KEY,
      defaultValue: false,
    });

    const onShowAnalyzer = useCallback(
      () =>
        openAnalyzer({
          hit,
          renderCellActions,
          onAlertUpdated,
          origin: FLYOUT_ORIGIN.VISUALIZATIONS_ANALYZER,
        }),
      [openAnalyzer, hit, renderCellActions, onAlertUpdated]
    );

    const onShowSessionView = useCallback(
      () =>
        openSessionView({
          hit,
          jumpToCursor: sessionViewConfig?.jumpToCursor,
          jumpToEntityId: sessionViewConfig?.jumpToEntityId,
          renderCellActions,
          onAlertUpdated,
          origin: FLYOUT_ORIGIN.VISUALIZATIONS_SESSION_VIEW,
        }),
      [
        openSessionView,
        hit,
        onAlertUpdated,
        renderCellActions,
        sessionViewConfig?.jumpToCursor,
        sessionViewConfig?.jumpToEntityId,
      ]
    );

    const onShowGraph = useCallback(
      () =>
        openDocumentGraph({
          hit,
          renderCellActions,
          onAlertUpdated,
          origin: FLYOUT_ORIGIN.VISUALIZATIONS_GRAPH,
        }),
      [openDocumentGraph, hit, renderCellActions, onAlertUpdated]
    );

    return (
      <ExpandableSection
        data-test-subj={VISUALIZATION_SECTION_TEST_ID}
        expanded={expanded}
        gutterSize="m"
        localStorageKey={FLYOUT_STORAGE_KEYS.OVERVIEW_TAB_EXPANDED_SECTIONS}
        sectionId={LOCAL_STORAGE_SECTION_KEY}
        title={VISUALIZATION_SECTION_TITLE}
      >
        <EuiPanel hasBorder paddingSize="none" data-test-subj={VISUALIZATION_TABS_TEST_ID}>
          <div
            css={css`
              padding: 0 ${euiTheme.size.m};
            `}
          >
            <EuiTabs size="m" bottomBorder>
              {tabs.map(({ id, label, disabled }) => (
                <EuiTab
                  key={id}
                  isSelected={id === selectedTabId}
                  disabled={disabled}
                  onClick={() => setPickedTabId(id)}
                  data-test-subj={VISUALIZATION_TAB_TEST_ID(id)}
                >
                  {label}
                </EuiTab>
              ))}
            </EuiTabs>
          </div>
          {selectedTabId === 'analyzer' && (
            <AnalyzerPreviewContainer
              disableNavigation={isRulePreview}
              hit={hit}
              onShowAnalyzer={onShowAnalyzer}
              shouldUseAncestor={isRulePreview}
              showIcon={false}
              variant="plain"
            />
          )}
          {selectedTabId === 'graph' && (
            <GraphPreviewContainer
              hit={hit}
              onShowGraph={isRulePreview ? undefined : onShowGraph}
              showIcon={false}
              variant="plain"
            />
          )}
          {selectedTabId === 'session' && (
            <SessionPreviewContainer
              disableNavigation={isRulePreview}
              hit={hit}
              onShowSessionView={onShowSessionView}
              showIcon={false}
              variant="plain"
            />
          )}
        </EuiPanel>
      </ExpandableSection>
    );
  }
);

VisualizationsSection.displayName = 'VisualizationsSection';
