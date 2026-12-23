/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { capitalize } from 'lodash';
import { usePhaseColors } from '@kbn/data-lifecycle-phases';
import type {
  LifecycleTimelineEndLabel,
  LifecycleTimelinePeriod,
  LifecycleTimelineTick,
  LifecycleTimelineTrackItem,
} from '@kbn/data-lifecycle-phases';
import type { PhaseName } from '@kbn/streams-schema';
import type { FrozenPhaseCallouts } from './data_lifecycle_summary';
import type { TimelineSegment } from './data_lifecycle_segments';
import type { LifecyclePhase } from './lifecycle_types';
import type { StablePhaseSlot } from './stable_phase_columns';
import { LifecyclePhasePopoverContent } from './lifecycle_phase_popover_content';

const INFINITE_LABEL = '∞';

export interface LifecyclePhaseTrackItemsOptions {
  phases: LifecyclePhase[];
  phaseColumnSpans: number[];
  stableSlots?: StablePhaseSlot[];
  onPhaseClick?: (phase: LifecyclePhase, index: number) => void;
  testSubjPrefix?: string;
  showPhaseActions?: boolean;
  onRemovePhase?: (phaseName: string) => void;
  onEditPhase?: (phaseName: string) => void;
  shouldShowEditPhaseAction?: (phaseName: string) => boolean;
  shouldShowRemovePhaseAction?: (phaseName: string) => boolean;
  editedPhaseName?: string;
  canManageLifecycle: boolean;
  isEditLifecycleFlyoutOpen?: boolean;
  /** While true, all click interactions are disabled: no popover opens and no navigation occurs. */
  disableInteractions?: boolean;
  frozenPhaseCallouts?: FrozenPhaseCallouts;
}

/** Each phase as a period of the shared timeline, with today's popover content. */
export const useLifecyclePhaseTrackItems = ({
  phases,
  phaseColumnSpans,
  stableSlots,
  onPhaseClick,
  testSubjPrefix,
  showPhaseActions,
  onRemovePhase,
  onEditPhase,
  shouldShowEditPhaseAction,
  shouldShowRemovePhaseAction,
  editedPhaseName,
  canManageLifecycle,
  isEditLifecycleFlyoutOpen = false,
  disableInteractions = false,
  frozenPhaseCallouts,
}: LifecyclePhaseTrackItemsOptions): LifecycleTimelineTrackItem[] => {
  const phaseColors = usePhaseColors();
  const titleIdPrefix = useGeneratedHtmlId({
    prefix: 'streamsLifecyclePhasePopoverTitle',
  });
  const prefix = testSubjPrefix ? `${testSubjPrefix}-` : '';

  // With stable slots, a phase that doesn't own its slot isn't shown.
  return phases.flatMap((phase, index) => {
    const slot = stableSlots?.find((candidate) => candidate.phase === phase);
    if (stableSlots && !slot) return [];
    const gridColumn = slot
      ? `${slot.columnStart} / span 1`
      : `span ${phaseColumnSpans[index] ?? 1}`;

    const isDelete = phase.isDelete === true;
    // Use the stable schema name (not the localized label) for identity: frozen's label is
    // translated but its name is always 'frozen'.
    const phaseId = phase.name;
    const shouldShowEdit = shouldShowEditPhaseAction ? shouldShowEditPhaseAction(phase.name) : true;
    const shouldShowRemove = shouldShowRemovePhaseAction
      ? shouldShowRemovePhaseAction(phase.name)
      : true;
    const frozenCallouts = phaseId === 'frozen' && !isDelete ? frozenPhaseCallouts : undefined;
    const showWarning =
      Boolean(frozenCallouts?.showDefaultRepositoryCallout) ||
      Boolean(frozenCallouts?.showEnterpriseCallout && frozenCallouts.onUpgradeEnterprise);
    // While any lifecycle-editing flyout is open the timeline is in preview mode, where the stored
    // sizes (which describe the currently applied lifecycle) would be misleading.
    const size =
      !isDelete && !isEditLifecycleFlyoutOpen && !disableInteractions ? phase.size : undefined;
    const titleId = `${titleIdPrefix}-${index}`;

    const popoverContent =
      disableInteractions || isEditLifecycleFlyoutOpen
        ? undefined
        : ({ closePopover }: { closePopover: () => void }) => (
            <LifecyclePhasePopoverContent
              titleId={titleId}
              closePopover={closePopover}
              description={phase.description}
              isReadOnly={phase.isReadOnly}
              isRemoveDisabled={phase.isRemoveDisabled}
              removeDisabledReason={phase.removeDisabledReason}
              name={phase.name}
              label={phase.label}
              minAge={phase.min_age}
              showActions={showPhaseActions}
              testSubjPrefix={testSubjPrefix}
              onRemovePhase={shouldShowRemove ? onRemovePhase : undefined}
              onEditPhase={shouldShowEdit ? onEditPhase : undefined}
              canManageLifecycle={canManageLifecycle}
              docsCount={isDelete ? undefined : phase.docsCount}
              sizeInBytes={isDelete ? undefined : phase.sizeInBytes}
              searchableSnapshot={isDelete ? undefined : phase.searchableSnapshot}
              {...(frozenCallouts ?? {})}
              isDelete={isDelete}
            />
          );

    let onClick: (() => void) | undefined;
    if (!disableInteractions) {
      onClick = isEditLifecycleFlyoutOpen
        ? () => (shouldShowEdit ? onEditPhase : undefined)?.(phaseId)
        : () => onPhaseClick?.(phase, index);
    }

    const bar = isDelete
      ? `${prefix}lifecyclePhase-delete-button`
      : `${prefix}lifecyclePhase-${phase.label}-button`;

    const period: LifecycleTimelinePeriod = {
      // The slot keeps the bar mounted when its phase changes name, like from ILM to a data stream lifecycle.
      id: slot?.slot ?? phaseId,
      label: isDelete
        ? i18n.translate('xpack.streams.streamDetailLifecycle.deletePhase.iconTitle', {
            defaultMessage: 'Delete phase',
          })
        : capitalize(phase.label),
      color: isDelete ? phaseColors.delete : phase.color,
      size,
      ariaLabel: isDelete
        ? i18n.translate('xpack.streams.streamDetailLifecycle.deletePhase.ariaLabel', {
            defaultMessage: 'Delete phase',
          })
        : i18n.translate('xpack.streams.streamDetailLifecycle.phase.ariaLabel', {
            defaultMessage: '{phase} phase',
            values: { phase: phase.label },
          }),
      isEndMarker: isDelete,
      warning: showWarning
        ? i18n.translate('xpack.streams.streamDetailLifecycle.phaseWarningIconAriaLabel', {
            defaultMessage: '{phase} phase requires attention',
            values: { phase: capitalize(phase.label) },
          })
        : undefined,
      popoverContent,
      popoverProps: { panelPaddingSize: 'none', 'aria-labelledby': titleId },
      onClick,
      isHighlighted: Boolean(editedPhaseName && editedPhaseName === phase.name),
      testSubjects: {
        bar,
        name: `${prefix}lifecyclePhase-${phase.label}-name`,
        size: `${prefix}lifecyclePhase-${phase.label}-size`,
        icon: `${prefix}dataLifecycle-delete-icon`,
        warningIcon: `${prefix}lifecyclePhase-${phase.label}-warningIcon`,
      },
    };

    const next = phases[index + 1];
    return [
      {
        period,
        startLabel: phase.min_age ?? '0',
        endLabel: isDelete ? INFINITE_LABEL : (next?.min_age ?? INFINITE_LABEL),
        gridColumn,
      },
    ];
  });
};

// Stable identity so React reconciles by segment rather than position: inserting/removing a
// downsample step must not shift keys of the surrounding segments (which would misfire the
// fade-in). Steps carry `stepIndex`; delete/frozen are role-unique; phase boundaries use their age.
const getSegmentKey = (segment: TimelineSegment, index: number): string => {
  if (segment.stepIndex !== undefined) return `step-${segment.stepIndex}`;
  if (segment.isDelete) return 'delete';
  if (segment.isFrozen) return 'frozen';
  return segment.leftValue !== undefined ? `age-${segment.leftValue}` : `index-${index}`;
};

export const buildLifecycleTimelineTicks = ({
  phases,
  segments,
  isRetentionInfinite,
  invalidPhases,
  invalidStepIndices,
}: {
  phases: LifecyclePhase[];
  segments: TimelineSegment[];
  isRetentionInfinite: boolean;
  invalidPhases?: PhaseName[];
  invalidStepIndices?: number[];
}): {
  ticks: LifecycleTimelineTick[];
  endLabel?: LifecycleTimelineEndLabel;
} => {
  const invalidPhasesSet = new Set<string>(invalidPhases ?? []);
  const invalidStepIndicesSet = new Set<number>(invalidStepIndices ?? []);
  // When phases and segments line up 1:1 (ILM, or DSL without downsample steps) map the invalid
  // phase by index/name. Otherwise (DSL downsample steps add extra columns) match by segment
  // identity: delete and frozen are the only phases that can be invalid, and both are tagged, so
  // this also works when a frozen value is invalid/clamped to 0d.
  const isPhaseAligned = phases.length === segments.length;

  const ticks = segments.map<LifecycleTimelineTick>((segment, index) => {
    const phaseNameAtIndex = isPhaseAligned ? phases[index]?.name : undefined;
    const isInvalidPhasePoint = isPhaseAligned
      ? phaseNameAtIndex !== undefined && invalidPhasesSet.has(phaseNameAtIndex)
      : segment.isDelete
        ? invalidPhasesSet.has('delete')
        : segment.isFrozen
          ? invalidPhasesSet.has('frozen')
          : false;
    const isInvalid =
      isInvalidPhasePoint ||
      (segment.stepIndex !== undefined && invalidStepIndicesSet.has(segment.stepIndex));

    return {
      id: getSegmentKey(segment, index),
      label: segment.leftValue ?? '',
      isInvalid,
      'data-test-subj': `dataLifecycleTimeline-value-${segment.leftValue}${
        isInvalid ? '-invalid' : ''
      }`,
      gridColumn: segment.columnStart !== undefined ? `${segment.columnStart} / span 1` : undefined,
    };
  });

  return {
    ticks,
    endLabel: isRetentionInfinite
      ? {
          label: INFINITE_LABEL,
          isInfinite: true,
          'data-test-subj': 'dataLifecycleTimeline-infinite',
        }
      : undefined,
  };
};
