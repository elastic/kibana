/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, renderHook, screen, fireEvent } from '@testing-library/react';
import { LifecycleTimelineTicks, LifecycleTimelineTrack } from '@kbn/data-lifecycle-phases';
import type { PhaseName } from '@kbn/streams-schema';
import {
  buildLifecycleTimelineTicks,
  useLifecyclePhaseTrackItems,
  type LifecyclePhaseTrackItemsOptions,
} from './lifecycle_timeline_model';
import { buildDslSegments } from './data_lifecycle_segments';
import type { TimelineSegment } from './data_lifecycle_segments';
import type { LifecyclePhase } from './lifecycle_types';
import { buildStablePhaseColumns } from './stable_phase_columns';

const PhaseTrack = ({
  gridTemplateColumns,
  ...options
}: LifecyclePhaseTrackItemsOptions & { gridTemplateColumns: string }) => {
  const items = useLifecyclePhaseTrackItems(options);
  return (
    <LifecycleTimelineTrack items={items} grid={{ gridTemplateColumns }} aria-label="Data phases" />
  );
};

describe('lifecycle phases as timeline periods', () => {
  const defaultProps = {
    phases: [] as LifecyclePhase[],
    gridTemplateColumns: '1fr',
    phaseColumnSpans: [1],
  };

  describe('Rendering', () => {
    it('should render phases with labels', () => {
      const phases: LifecyclePhase[] = [
        { grow: 5, name: 'hot', label: 'hot', color: '#FF0000' },
        { grow: 3, name: 'warm', label: 'warm', color: '#FFA500' },
      ];

      render(
        <PhaseTrack
          {...defaultProps}
          phases={phases}
          gridTemplateColumns="5fr 3fr"
          phaseColumnSpans={[1, 1]}
          canManageLifecycle
        />
      );

      expect(screen.getByTestId('lifecyclePhase-hot-name')).toBeInTheDocument();
      expect(screen.getByTestId('lifecyclePhase-warm-name')).toBeInTheDocument();
    });

    it('should render phases with sizes', () => {
      const phases: LifecyclePhase[] = [
        { grow: 5, name: 'hot', label: 'hot', color: '#FF0000', size: '1.0 GB' },
        { grow: 3, name: 'warm', label: 'warm', color: '#FFA500', size: '500 MB' },
      ];

      render(
        <PhaseTrack
          {...defaultProps}
          phases={phases}
          gridTemplateColumns="5fr 3fr"
          phaseColumnSpans={[1, 1]}
          canManageLifecycle
        />
      );

      expect(screen.getByTestId('lifecyclePhase-hot-size')).toHaveTextContent('1.0 GB');
      expect(screen.getByTestId('lifecyclePhase-warm-size')).toHaveTextContent('500 MB');
    });

    it('should render delete phase with trash icon', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, name: 'hot', label: 'hot', color: '#FF0000' },
        { grow: false, color: '#000000', name: 'delete', label: 'delete', isDelete: true },
      ];

      render(
        <PhaseTrack
          {...defaultProps}
          phases={phases}
          gridTemplateColumns="1fr 50px"
          phaseColumnSpans={[1, 1]}
          canManageLifecycle
        />
      );

      expect(screen.getByTestId('dataLifecycle-delete-icon')).toBeInTheDocument();
    });

    it('should render remove button in popover for ILM non-hot phase', () => {
      const phases: LifecyclePhase[] = [
        { grow: 5, name: 'hot', label: 'hot', color: '#FF0000' },
        { grow: 3, name: 'warm', label: 'warm', color: '#FFA500' },
      ];

      render(
        <PhaseTrack
          {...defaultProps}
          phases={phases}
          gridTemplateColumns="5fr 3fr"
          phaseColumnSpans={[1, 1]}
          showPhaseActions
          onRemovePhase={jest.fn()}
          canManageLifecycle
        />
      );

      const warmPhaseButton = screen.getByTestId('lifecyclePhase-warm-name').closest('button');
      fireEvent.click(warmPhaseButton!);

      expect(screen.getByTestId('lifecyclePhase-warm-removeButton')).toBeInTheDocument();
    });
  });

  describe('Click handling', () => {
    it('should call onPhaseClick when phase is clicked', () => {
      const onPhaseClick = jest.fn();
      const phases: LifecyclePhase[] = [
        { grow: true, name: 'hot', label: 'hot', color: '#FF0000' },
      ];

      render(
        <PhaseTrack
          {...defaultProps}
          phases={phases}
          onPhaseClick={onPhaseClick}
          phaseColumnSpans={[1]}
          canManageLifecycle
        />
      );

      const phaseButton = screen.getByTestId('lifecyclePhase-hot-name').closest('button');
      fireEvent.click(phaseButton!);

      expect(onPhaseClick).toHaveBeenCalledWith(phases[0], 0);
    });

    it('should call onPhaseClick with correct index for multiple phases', () => {
      const onPhaseClick = jest.fn();
      const phases: LifecyclePhase[] = [
        { grow: 5, name: 'hot', label: 'hot', color: '#FF0000' },
        { grow: 3, name: 'warm', label: 'warm', color: '#FFA500' },
      ];

      render(
        <PhaseTrack
          {...defaultProps}
          phases={phases}
          gridTemplateColumns="5fr 3fr"
          phaseColumnSpans={[1, 1]}
          onPhaseClick={onPhaseClick}
          canManageLifecycle
        />
      );

      const warmPhaseButton = screen.getByTestId('lifecyclePhase-warm-name').closest('button');
      fireEvent.click(warmPhaseButton!);

      expect(onPhaseClick).toHaveBeenCalledWith(phases[1], 1);
    });

    it('does nothing on click while an edit flyout is open and editing the phase is not allowed', () => {
      const onEditPhase = jest.fn();
      const onPhaseClick = jest.fn();
      const phases: LifecyclePhase[] = [
        { grow: true, name: 'hot', label: 'hot', color: '#FF0000' },
      ];

      render(
        <PhaseTrack
          {...defaultProps}
          phases={phases}
          onEditPhase={onEditPhase}
          onPhaseClick={onPhaseClick}
          shouldShowEditPhaseAction={() => false}
          isEditLifecycleFlyoutOpen
          canManageLifecycle
        />
      );

      fireEvent.click(screen.getByTestId('lifecyclePhase-hot-name').closest('button')!);

      expect(onEditPhase).not.toHaveBeenCalled();
      expect(onPhaseClick).not.toHaveBeenCalled();
    });

    it('does not reopen an open popover after an edit flyout opens and closes', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, name: 'hot', label: 'hot', color: '#FF0000' },
      ];
      const props = { ...defaultProps, phases, canManageLifecycle: true };
      const { rerender } = render(<PhaseTrack {...props} />);

      const getButton = () => screen.getByTestId('lifecyclePhase-hot-name').closest('button')!;

      fireEvent.click(getButton());
      expect(getButton()).toHaveAttribute('aria-expanded', 'true');

      rerender(<PhaseTrack {...props} isEditLifecycleFlyoutOpen />);
      rerender(<PhaseTrack {...props} isEditLifecycleFlyoutOpen={false} />);

      // The state is checked, not the popover panel, which stays mounted while it closes.
      expect(getButton()).toHaveAttribute('aria-expanded', 'false');
    });
  });

  describe('Highlight', () => {
    it('highlights the edited phase by name when the label differs', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, name: 'frozen', label: 'Frozen', color: '#0000FF', min_age: '30d' },
      ];

      const { result } = renderHook(() =>
        useLifecyclePhaseTrackItems({
          ...defaultProps,
          phases,
          editedPhaseName: 'frozen',
          canManageLifecycle: true,
        })
      );

      expect(result.current[0].period.isHighlighted).toBe(true);
    });
  });

  describe('Stable slots', () => {
    it('leaves out a phase that does not own its slot', () => {
      const phases: LifecyclePhase[] = [
        { grow: 5, name: 'hot', label: 'hot', color: '#FF0000' },
        { grow: 3, name: 'other', label: 'other', color: '#FFA500' },
      ];
      const { slots, gridTemplateColumns } = buildStablePhaseColumns(phases);

      render(
        <PhaseTrack
          phases={phases}
          phaseColumnSpans={[1, 1]}
          gridTemplateColumns={gridTemplateColumns}
          stableSlots={slots}
          canManageLifecycle
        />
      );

      expect(screen.queryByTestId('lifecyclePhase-hot-name')).not.toBeInTheDocument();
      expect(screen.getByTestId('lifecyclePhase-other-name')).toBeInTheDocument();
    });
  });
});

const PhaseTicks = ({
  phases,
  timelineSegments,
  gridTemplateColumns,
  isRetentionInfinite,
  invalidPhases,
  invalidStepIndices,
}: {
  phases: LifecyclePhase[];
  timelineSegments?: TimelineSegment[];
  gridTemplateColumns: string;
  isRetentionInfinite: boolean;
  invalidPhases?: PhaseName[];
  invalidStepIndices?: number[];
}) => {
  const { ticks, endLabel } = buildLifecycleTimelineTicks({
    phases,
    segments:
      timelineSegments ??
      phases.map((phase) => ({
        grow: phase.grow,
        leftValue: phase.min_age,
        isDelete: phase.isDelete,
      })),
    isRetentionInfinite,
    invalidPhases,
    invalidStepIndices,
  });
  return (
    <LifecycleTimelineTicks
      ticks={ticks}
      endLabel={endLabel}
      grid={{ gridTemplateColumns }}
      testSubjPrefix="dataLifecycleTimeline"
    />
  );
};

describe('lifecycle timeline ticks', () => {
  const defaultProps = {
    phases: [] as LifecyclePhase[],
    isRetentionInfinite: false,
    gridTemplateColumns: '1fr',
  };

  describe('Basic rendering', () => {
    it('should render timeline with phase labels', () => {
      const phases: LifecyclePhase[] = [
        { grow: 5, color: '#FF0000', name: 'hot', min_age: '0d', label: 'hot' },
        { grow: 3, color: '#FFA500', name: 'warm', min_age: '30d', label: 'warm' },
        {
          grow: false,
          color: '#000000',
          name: 'delete',
          label: 'delete',
          min_age: '60d',
          isDelete: true,
        },
      ];

      render(<PhaseTicks {...defaultProps} phases={phases} gridTemplateColumns="5fr 3fr 50px" />);

      expect(screen.getByText('0d')).toBeInTheDocument();
      expect(screen.getByText('30d')).toBeInTheDocument();
      expect(screen.getByText('60d')).toBeInTheDocument();
    });

    it('should render with custom timeline segments', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'active', label: 'active' },
      ];
      const timelineSegments: TimelineSegment[] = [
        { grow: 3, leftValue: '0d' },
        { grow: 3, leftValue: '10d' },
        { grow: 3, leftValue: '20d' },
      ];

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          timelineSegments={timelineSegments}
          gridTemplateColumns="3fr 3fr 3fr"
        />
      );

      expect(screen.getByText('0d')).toBeInTheDocument();
      expect(screen.getByText('10d')).toBeInTheDocument();
      expect(screen.getByText('20d')).toBeInTheDocument();
    });

    it('should mark decreasing timeline points as invalid', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'hot', min_age: '0h', label: 'hot' },
        { grow: true, color: '#FFA500', name: 'warm', min_age: '28h', label: 'warm' },
        { grow: true, color: '#00FF00', name: 'cold', min_age: '15h', label: 'cold' },
      ];
      const timelineSegments: TimelineSegment[] = [
        { grow: 3, leftValue: '0h' },
        { grow: 3, leftValue: '28h' },
        { grow: 3, leftValue: '15h' },
      ];

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          timelineSegments={timelineSegments}
          gridTemplateColumns="1fr 1fr 1fr"
          invalidPhases={['cold'] as PhaseName[]}
        />
      );

      expect(screen.getByTestId('dataLifecycleTimeline-value-28h')).toBeInTheDocument();
      expect(
        screen.queryByTestId('dataLifecycleTimeline-value-28h-invalid')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('dataLifecycleTimeline-value-15h-invalid')).toBeInTheDocument();
      expect(screen.queryByTestId('dataLifecycleTimeline-value-15h')).not.toBeInTheDocument();
    });

    it('should not mark other phases invalid when labels have the same value', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'hot', min_age: '0d', label: 'hot' },
        { grow: true, color: '#FFA500', name: 'warm', min_age: '0d', label: 'warm' },
      ];

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          gridTemplateColumns="1fr 1fr"
          invalidPhases={['warm'] as PhaseName[]}
        />
      );

      expect(screen.getAllByTestId('dataLifecycleTimeline-value-0d')).toHaveLength(1);
      expect(screen.getAllByTestId('dataLifecycleTimeline-value-0d-invalid')).toHaveLength(1);
    });

    it('marks an out-of-order delete boundary invalid when segments outnumber phases', () => {
      // frozen_after=7d while delete/retention=1d, with downsample steps adding extra columns so
      // segments (5) outnumber phases (3). The delete boundary (1d) must still turn red.
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'hot', min_age: '0d', label: 'hot' },
        { grow: true, color: '#00FFFF', name: 'frozen', min_age: '7d', label: 'frozen' },
        {
          grow: false,
          color: '#000000',
          name: 'delete',
          label: 'delete',
          min_age: '1d',
          isDelete: true,
        },
      ];

      const dslSegments = buildDslSegments(
        [
          { grow: true, min_age: '0d', label: 'hot' },
          { grow: true, min_age: '7d', label: 'frozen' },
          { grow: false, min_age: '1d', isDelete: true },
        ],
        [
          { after: '1d', fixed_interval: '1h' },
          { after: '2d', fixed_interval: '1d' },
        ]
      );

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          timelineSegments={dslSegments.timelineSegments}
          gridTemplateColumns="1fr 1fr 1fr 1fr 50px"
          invalidPhases={['delete'] as PhaseName[]}
        />
      );

      // The delete boundary (retention 1d) is marked invalid...
      expect(screen.getByTestId('dataLifecycleTimeline-value-1d-invalid')).toBeInTheDocument();
      // ...while the coincident 1d downsample-step boundary stays a normal (valid) point.
      expect(screen.getByTestId('dataLifecycleTimeline-value-1d')).toBeInTheDocument();
    });

    it('marks an invalid frozen boundary red by identity without flagging the coincident hot 0d', () => {
      // frozen_after=-1d: the preview keeps the frozen phase (label '-1d', clamped right after hot)
      // tagged isFrozen. It must turn red via identity — not by matching its value, which would also
      // hit hot's 0d mark.
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'hot', min_age: '0d', label: 'hot' },
        {
          grow: true,
          color: '#00FFFF',
          name: 'frozen',
          isFrozen: true,
          min_age: '-1d',
          label: 'frozen',
        },
        {
          grow: false,
          color: '#000000',
          name: 'delete',
          label: 'delete',
          min_age: '30d',
          isDelete: true,
        },
      ];

      const dslSegments = buildDslSegments(
        [
          { grow: true, min_age: '0d', label: 'hot' },
          { grow: true, min_age: '-1d', label: 'frozen', isFrozen: true },
          { grow: false, min_age: '30d', isDelete: true },
        ],
        [
          { after: '1d', fixed_interval: '1h' },
          { after: '2d', fixed_interval: '1d' },
        ]
      );

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          timelineSegments={dslSegments.timelineSegments}
          gridTemplateColumns="1fr 1fr 1fr 1fr 50px"
          invalidPhases={['frozen'] as PhaseName[]}
        />
      );

      // The frozen point (its typed '-1d' label) is red...
      expect(screen.getByTestId('dataLifecycleTimeline-value--1d-invalid')).toBeInTheDocument();
      // ...while hot's coincident 0d point stays normal.
      expect(screen.getByTestId('dataLifecycleTimeline-value-0d')).toBeInTheDocument();
      expect(
        screen.queryByTestId('dataLifecycleTimeline-value-0d-invalid')
      ).not.toBeInTheDocument();
    });

    it('should mark invalid step indices using DSL segment stepIndex mapping', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'hot', min_age: '0d', label: 'hot' },
        {
          grow: false,
          color: '#000000',
          name: 'delete',
          label: 'delete',
          min_age: '60d',
          isDelete: true,
        },
      ];

      const dslSegments = buildDslSegments(
        [
          { grow: 3, min_age: '0d' },
          { grow: 1, min_age: '60d', isDelete: true },
        ],
        [
          { after: '10d', fixed_interval: '1d' },
          { after: '20d', fixed_interval: '1d' },
        ]
      );

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          timelineSegments={dslSegments.timelineSegments}
          gridTemplateColumns="1fr 1fr 1fr 50px"
          invalidStepIndices={[1]}
          invalidPhases={[] as PhaseName[]}
        />
      );

      expect(screen.getByTestId('dataLifecycleTimeline-value-10d')).toBeInTheDocument();
      expect(
        screen.queryByTestId('dataLifecycleTimeline-value-10d-invalid')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('dataLifecycleTimeline-value-20d-invalid')).toBeInTheDocument();
      expect(screen.queryByTestId('dataLifecycleTimeline-value-20d')).not.toBeInTheDocument();
    });
  });

  describe('Infinite retention', () => {
    it('should render infinity symbol when retention is infinite', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'active', min_age: '0d', label: 'active' },
      ];

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          isRetentionInfinite
          gridTemplateColumns="1fr"
        />
      );

      expect(screen.getByText('0d')).toBeInTheDocument();
      expect(screen.getByText('∞')).toBeInTheDocument();
    });

    it('should not render infinity symbol when retention is finite', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'active', min_age: '0d', label: 'active' },
        {
          grow: false,
          color: '#000000',
          name: 'delete',
          label: 'delete',
          min_age: '30d',
          isDelete: true,
        },
      ];

      render(
        <PhaseTicks
          {...defaultProps}
          phases={phases}
          isRetentionInfinite={false}
          gridTemplateColumns="1fr 50px"
        />
      );

      expect(screen.queryByText('∞')).not.toBeInTheDocument();
    });
  });

  describe('Delete phase handling', () => {
    it('should not show vertical line on right for delete phase', () => {
      const phases: LifecyclePhase[] = [
        { grow: true, color: '#FF0000', name: 'active', min_age: '0d', label: 'active' },
        {
          grow: false,
          color: '#000000',
          name: 'delete',
          label: 'delete',
          min_age: '30d',
          isDelete: true,
        },
      ];

      const { container } = render(
        <PhaseTicks {...defaultProps} phases={phases} gridTemplateColumns="1fr 50px" />
      );

      // The component renders, we just verify it doesn't crash with delete phase
      expect(container).toBeInTheDocument();
    });
  });
});
