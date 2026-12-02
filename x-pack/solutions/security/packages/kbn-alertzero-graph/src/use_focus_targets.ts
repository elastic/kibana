/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { FitViewOptions } from '@xyflow/react';
import { i18n } from '@kbn/i18n';
import type { CanvasFocusTarget } from './types';

const getFocusNextTooltip = (label: string, position: number, total: number): string =>
  i18n.translate('xpack.alertzero.trails.graph.focus.nextTooltip', {
    defaultMessage: '{label}, {position} of {total} (Space)',
    values: { label, position, total },
  });

const getFocusAnnouncement = (label: string, position: number, total: number): string =>
  i18n.translate('xpack.alertzero.trails.graph.focus.announcement', {
    defaultMessage: 'Focused: {label}, {position} of {total}',
    values: { label, position, total },
  });

/** The cycle needs this many targets to be of any use. */
export const MIN_FOCUS_TARGETS = 2;

export interface FocusRequest {
  /** The nodes to fit. A new object for every jump, so that jumping to the same target again fits again. */
  nodeIds: string[];
}

interface CycleState {
  /** The ids of the targets the index belongs to: another set of targets starts the cycle over. */
  key: string;
  /** The options of the initial fit the index belongs to: fitting the initial view again starts the cycle over. */
  initialFit: FitViewOptions;
  index: number;
  /** What the last jump asks the view to fit; undefined until the first jump, as the initial view is the caller's. */
  request: FocusRequest | undefined;
}

export interface FocusTargets {
  /** True when there are enough targets for the button and the Space key. */
  enabled: boolean;
  cycle: () => void;
  /** The tooltip of the button: the next target, its position and the shortcut. */
  nextTooltip: string;
  /** The text for the live region: the target the last jump went to; empty before the first jump. */
  announcement: string;
  /** What the last jump asks the view to fit; undefined before the first jump. */
  request: FocusRequest | undefined;
}

/**
 * The cycle through the focus targets that are in the graph. The first target is where the initial view
 * is (the caller's `initialFitNodeIds`), so the first jump goes to the second one; the cycle wraps and
 * starts over, without a jump, when the ids of the targets change or `initialFit` does (the canvas fits
 * its initial view again, so the view is back on the first target whatever the cycle says).
 */
export const useFocusTargets = (
  focusTargets: readonly CanvasFocusTarget[],
  knownNodeIds: ReadonlySet<string>,
  initialFit: FitViewOptions
): FocusTargets => {
  const targets = useMemo(
    () =>
      focusTargets
        .map(({ id, label, nodeIds }) => ({
          id,
          label,
          nodeIds: nodeIds.filter((nodeId) => knownNodeIds.has(nodeId)),
        }))
        .filter(({ nodeIds }) => nodeIds.length > 0),
    [focusTargets, knownNodeIds]
  );
  const key = useMemo(() => targets.map(({ id }) => id).join('\u0000'), [targets]);
  const total = targets.length;
  const enabled = total >= MIN_FOCUS_TARGETS;

  const fresh: CycleState = { key, initialFit, index: 0, request: undefined };
  const [state, setState] = useState<CycleState>(fresh);
  const isCurrent = (candidate: CycleState) =>
    candidate.key === key && candidate.initialFit === initialFit;
  // Derived state: a cycle that belongs to other targets or another initial view is dropped for good, so
  // that it does not come back when its key does (A, B, A).
  if (!isCurrent(state)) setState(fresh);
  const current = isCurrent(state) ? state : fresh;

  const cycle = useCallback(() => {
    if (!enabled) return;
    setState((previous) => {
      const from = previous.key === key && previous.initialFit === initialFit ? previous.index : 0;
      const index = (from + 1) % total;
      return { key, initialFit, index, request: { nodeIds: targets[index].nodeIds } };
    });
  }, [enabled, key, initialFit, total, targets]);

  const nextIndex = total === 0 ? 0 : (current.index + 1) % total;
  const next = targets[nextIndex];
  const active = targets[current.index];

  return {
    enabled,
    cycle,
    nextTooltip: next ? getFocusNextTooltip(next.label, nextIndex + 1, total) : '',
    announcement:
      current.request && active ? getFocusAnnouncement(active.label, current.index + 1, total) : '',
    request: current.request,
  };
};
