/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import {
  EuiFlexGroup,
  EuiPanel,
  EuiSkeletonRectangle,
  EuiSpacer,
  EuiText,
  EuiFlexItem,
} from '@elastic/eui';
import type { DownsampleStep } from '@kbn/streams-schema/src/models/ingest/lifecycle';
import type { PhaseName } from '@kbn/streams-schema';
import { i18n } from '@kbn/i18n';
import { LifecycleTimelineTicks, LifecycleTimelineTrack } from '@kbn/data-lifecycle-phases';
import {
  buildLifecycleTimelineTicks,
  useLifecyclePhaseTrackItems,
} from './lifecycle_timeline_model';
import { DownsamplingBar } from './downsampling_bar';
import { resolveLifecycleGridLayout } from './lifecycle_grid_layout';
import { type LifecyclePhase } from './lifecycle_types';

const PHASES_LABEL = i18n.translate('xpack.streams.dataLifecycleSummary.panelLabel', {
  defaultMessage: 'Data phases',
});

export interface DataLifecycleSummaryModel {
  phases: LifecyclePhase[];
  loading?: boolean;
  downsampleSteps?: DownsampleStep[];
  testSubjPrefix?: string;
}

export interface DataLifecycleSummaryCapabilities {
  canManageLifecycle: boolean;
}

export interface FrozenPhaseCallouts {
  showEnterpriseCallout?: boolean;
  onUpgradeEnterprise?: () => void;
  showDefaultRepositoryCallout?: boolean;
  /** Navigate directly to the create-repository page instead of opening a modal. */
  createDefaultRepositoryHref?: string;
  /**
   * URL to the Snapshot and Restore repositories list. When the user already has repositories
   * configured (see `hasExistingRepositories`) the callout directs them here to pick one as the
   * default instead of creating a new repository.
   */
  manageRepositoriesUrl?: string;
  /** Whether the user already has at least one snapshot repository configured. */
  hasExistingRepositories?: boolean;
  onRefreshDefaultRepository?: () => void;
  isRefreshingDefaultRepository?: boolean;
}

export interface DataLifecycleSummaryPhaseActions {
  onPhaseClick?: (phase: LifecyclePhase, index: number) => void;
  onRemovePhase?: (phaseName: string) => void;
  onEditPhase?: (phaseName: string) => void;
  shouldShowEditPhaseAction?: (phaseName: string) => boolean;
  shouldShowRemovePhaseAction?: (phaseName: string) => boolean;
  showPhaseActions?: boolean;
}

export interface DataLifecycleSummaryDownsamplingActions {
  onRemoveDownsampleStep?: (stepNumber: number) => void;
  onEditDownsampleStep?: (stepNumber: number, phaseName?: string) => void;
}

export interface DataLifecycleSummaryUiState {
  editedPhaseName?: string;
  editedDownsampleStepIndex?: number;
  isEditLifecycleFlyoutOpen?: boolean;
  /** While true, all click interactions are disabled: no popover opens and no navigation occurs. */
  disableInteractions?: boolean;
  invalidPhases?: PhaseName[];
  invalidStepIndices?: number[];
  /**
   * Whether a preview is currently active. Grid widths only animate while it stays active (live
   * edits); entering/leaving the preview (open flyout, post-save refresh) snaps instead.
   */
  isPreviewActive?: boolean;
}

interface DataLifecycleSummaryProps {
  model: DataLifecycleSummaryModel;
  showDownsampling: boolean;
  capabilities: DataLifecycleSummaryCapabilities;
  title: React.ReactNode;
  titleBadge?: React.ReactNode;
  headerActions?: React.ReactNode;
  phaseActions?: DataLifecycleSummaryPhaseActions;
  downsamplingActions?: DataLifecycleSummaryDownsamplingActions;
  uiState?: DataLifecycleSummaryUiState;
  frozenPhaseCallouts?: FrozenPhaseCallouts;
}

export const DataLifecycleSummary = ({
  model,
  showDownsampling,
  capabilities,
  title,
  titleBadge,
  headerActions,
  phaseActions,
  downsamplingActions,
  uiState,
  frozenPhaseCallouts,
}: DataLifecycleSummaryProps) => {
  const { phases, downsampleSteps, loading = false, testSubjPrefix } = model;
  const { canManageLifecycle } = capabilities;

  const {
    editedPhaseName,
    editedDownsampleStepIndex,
    isEditLifecycleFlyoutOpen = false,
    disableInteractions = false,
    invalidPhases,
    invalidStepIndices,
    isPreviewActive = false,
  } = uiState ?? {};

  const showPhaseActions =
    phaseActions?.showPhaseActions ??
    Boolean(phaseActions?.onEditPhase || phaseActions?.onRemovePhase);

  const isRetentionInfinite = !phases.some((p) => p.isDelete);
  const showSkeleton = loading && phases.length === 0;

  // Readiness signal for tests: flips on every stats (re)fetch, not just the initial load. A preview
  // stays active after save until the refreshed data replaces it, so it also counts as not ready.
  const prefix = testSubjPrefix ? `${testSubjPrefix}-` : '';
  const statsReadinessTestSubj = `${prefix}dataLifecycleSummary-stats-${
    loading || isPreviewActive ? 'loading' : 'loaded'
  }`;

  // Only animate grid changes while the preview stays active between renders. Entering or leaving the
  // preview swaps between separately-computed models, so that render snaps instead of animating.
  const prevPreviewActiveRef = useRef(isPreviewActive);
  const animateGridChanges = isPreviewActive && prevPreviewActiveRef.current;
  useEffect(() => {
    prevPreviewActiveRef.current = isPreviewActive;
  }, [isPreviewActive]);

  const {
    phaseGridTemplateColumns,
    stableSlots,
    phaseColumnSpans,
    stepsGridTemplateColumns,
    downsamplingColumnStarts,
    timelineSegments: effectiveTimelineSegments,
    downsamplingSegments,
  } = resolveLifecycleGridLayout(phases, downsampleSteps, showDownsampling);

  const trackItems = useLifecyclePhaseTrackItems({
    phases,
    phaseColumnSpans,
    stableSlots,
    onPhaseClick: phaseActions?.onPhaseClick,
    testSubjPrefix,
    showPhaseActions,
    onRemovePhase: phaseActions?.onRemovePhase,
    onEditPhase: phaseActions?.onEditPhase,
    shouldShowEditPhaseAction: phaseActions?.shouldShowEditPhaseAction,
    shouldShowRemovePhaseAction: phaseActions?.shouldShowRemovePhaseAction,
    editedPhaseName,
    canManageLifecycle,
    isEditLifecycleFlyoutOpen,
    disableInteractions,
    frozenPhaseCallouts,
  });
  const { ticks, endLabel } = buildLifecycleTimelineTicks({
    phases,
    segments: effectiveTimelineSegments,
    isRetentionInfinite,
    invalidPhases,
    invalidStepIndices,
  });

  return (
    <EuiPanel
      hasShadow={false}
      hasBorder
      grow={false}
      paddingSize="s"
      css={{ height: '100%', borderTopLeftRadius: '0', borderBottomLeftRadius: '0' }}
      data-test-subj={statsReadinessTestSubj}
    >
      <EuiFlexGroup direction="column" gutterSize="s" css={{ height: '100%' }}>
        <EuiPanel hasShadow={false} hasBorder={false} paddingSize="s" grow={false}>
          <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
            <EuiFlexItem grow={false}>
              <EuiText>
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <h5 data-test-subj="dataLifecycleSummary-title">{title}</h5>
                  </EuiFlexItem>
                  {titleBadge && <EuiFlexItem grow={false}>{titleBadge}</EuiFlexItem>}
                </EuiFlexGroup>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{headerActions}</EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>

        <EuiPanel grow hasShadow={false} hasBorder={false} paddingSize="s">
          <EuiFlexGroup
            direction="column"
            gutterSize="none"
            justifyContent="center"
            css={{ height: '100%' }}
          >
            {showSkeleton ? (
              <EuiSkeletonRectangle
                width="100%"
                height={50}
                borderRadius="s"
                css={{ marginBottom: 35 }}
                data-test-subj="dataLifecycleSummary-skeleton"
              />
            ) : (
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {PHASES_LABEL}
                </EuiText>
                <EuiSpacer size="xs" />
                <LifecycleTimelineTrack
                  items={trackItems}
                  grid={{ gridTemplateColumns: phaseGridTemplateColumns }}
                  aria-label={PHASES_LABEL}
                  testSubjPrefix={testSubjPrefix}
                  animateGridChanges={animateGridChanges}
                />
                {showDownsampling && downsamplingSegments && (
                  <DownsamplingBar
                    segments={downsamplingSegments}
                    gridTemplateColumns={stepsGridTemplateColumns}
                    columnStarts={downsamplingColumnStarts}
                    animateGridChanges={animateGridChanges}
                    onRemoveStep={downsamplingActions?.onRemoveDownsampleStep}
                    onEditStep={downsamplingActions?.onEditDownsampleStep}
                    editedPhaseName={editedPhaseName}
                    editedDownsampleStepIndex={editedDownsampleStepIndex}
                    canManageLifecycle={canManageLifecycle}
                    isEditLifecycleFlyoutOpen={isEditLifecycleFlyoutOpen}
                    disableInteractions={disableInteractions}
                  />
                )}
                <EuiSpacer size="xs" />
                <EuiPanel hasShadow={false} hasBorder={false} paddingSize="xs">
                  <LifecycleTimelineTicks
                    ticks={ticks}
                    endLabel={endLabel}
                    grid={{ gridTemplateColumns: stepsGridTemplateColumns }}
                    testSubjPrefix="dataLifecycleTimeline"
                    animateGridChanges={animateGridChanges}
                  />
                </EuiPanel>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiPanel>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
