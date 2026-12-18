/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Edge, Node } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getConvergedNodes } from './get_converged_nodes';
import { prefersReducedMotion } from './use_insert_layout_animation';
import { SECTION_TOGGLE_WINDOW_MS } from './use_section_toggle_animation';

type Phase = 'idle' | 'converge' | 'layout';

interface Shown {
  readonly nodes: Node[];
  readonly edges: Edge[];
  readonly key: string | undefined;
}

interface UseFoldTransitionParams {
  readonly nodes: Node[];
  readonly edges: Edge[];
  /** Changes when the level of detail changes what the layout holds. */
  readonly lodKey: string | undefined;
}

/**
 * Plays a change of `lodKey` in two steps instead of swapping the layout at once. When steps
 * fold into a card, the old layout stays up for one beat while those steps slide together
 * and fade; then the new layout is shown, and the existing CSS transitions glide what remains
 * to its new place and fade the card in. A change that unfolds, or folds nothing that was
 * shown, goes straight to the second step. Someone who asks for reduced motion gets neither.
 *
 * Returns what to draw, the key of that layout (it lags `lodKey` during the first step, so
 * the viewport follows the layout and not the request), and whether a transition is running.
 */
export const useFoldTransition = ({
  nodes,
  edges,
  lodKey,
}: UseFoldTransitionParams): {
  readonly nodes: Node[];
  readonly edges: Edge[];
  readonly lodKey: string | undefined;
  readonly isAnimating: boolean;
} => {
  const [step, setStep] = useState<{ phase: Phase; seq: number }>({ phase: 'idle', seq: 0 });
  // The layout last drawn as it is, which is what a fold gathers the steps of.
  const shownRef = useRef<Shown>({ nodes, edges, key: lodKey });
  // The key whose transition has been started; a different `lodKey` is a new transition.
  const startedKeyRef = useRef(lodKey);
  const reducedMotion = prefersReducedMotion();

  const isNewKey = lodKey !== startedKeyRef.current;
  const converged = useMemo(
    () =>
      !reducedMotion && (isNewKey || step.phase === 'converge')
        ? getConvergedNodes(shownRef.current.nodes, nodes)
        : undefined,
    [reducedMotion, isNewKey, step.phase, nodes]
  );

  useEffect(() => {
    if (!isNewKey) return;
    startedKeyRef.current = lodKey;
    if (reducedMotion) return;
    setStep(({ seq }) => ({ phase: converged ? 'converge' : 'layout', seq: seq + 1 }));
  }, [isNewKey, lodKey, reducedMotion, converged]);

  // Each step lasts one transition. A new transition restarts the clock.
  useEffect(() => {
    if (step.phase === 'idle') return undefined;
    const timer = window.setTimeout(
      () =>
        setStep(({ seq }) => ({
          phase: step.phase === 'converge' ? 'layout' : 'idle',
          seq: seq + 1,
        })),
      SECTION_TOGGLE_WINDOW_MS
    );
    return () => window.clearTimeout(timer);
  }, [step]);

  const isGathering = converged !== undefined;
  useEffect(() => {
    if (!isGathering && !isNewKey) shownRef.current = { nodes, edges, key: lodKey };
  }, [isGathering, isNewKey, nodes, edges, lodKey]);

  return {
    nodes: converged ?? nodes,
    edges: isGathering ? shownRef.current.edges : edges,
    lodKey: isGathering ? shownRef.current.key : lodKey,
    isAnimating: !reducedMotion && (isNewKey || step.phase !== 'idle'),
  };
};
