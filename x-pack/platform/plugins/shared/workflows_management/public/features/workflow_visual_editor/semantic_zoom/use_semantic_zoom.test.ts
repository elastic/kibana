/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { WorkflowYaml } from '@kbn/workflows';
import { isVirtualSectionName } from './apply_semantic_clusters';
import { useSemanticZoom } from './use_semantic_zoom';

// Enough steps to be folded at all, in two long runs of one kind each.
const manySteps = (count: number, type: string, prefix: string) =>
  Array.from({ length: count }, (_, index) => ({ name: `${prefix}_${index}`, type }));
const bigWorkflow = {
  steps: [...manySteps(20, 'elasticsearch.search', 'search'), ...manySteps(20, 'slack', 'notify')],
} as unknown as WorkflowYaml;

const foldedHook = async () => {
  const hook = renderHook(() => useSemanticZoom({ workflow: bigWorkflow, enabled: true }));
  // The model's availability is asked for asynchronously; let it settle.
  await act(async () => {});
  // Far enough out for the first level to take over.
  act(() => hook.result.current.onZoomEnd(0.5));
  return hook;
};

describe('useSemanticZoom: opening a folded section', () => {
  it('folds runs of like steps into virtual sections', async () => {
    const { result } = await foldedHook();
    expect(result.current.level).toBe(1);
    expect(result.current.virtualSectionNames.size).toBeGreaterThan(0);
    for (const name of result.current.virtualSectionNames) {
      expect(isVirtualSectionName(name)).toBe(true);
    }
  });

  it('shows the steps of an opened section and folds them again on a second toggle', async () => {
    const { result } = await foldedHook();
    const [name] = [...result.current.virtualSectionNames];
    const folded = result.current.virtualSectionNames.size;
    const keyFolded = result.current.lodKey;

    act(() => result.current.toggleVirtualSection(name));
    expect(result.current.virtualSectionNames.has(name)).toBe(false);
    expect(result.current.virtualSectionNames.size).toBe(folded - 1);
    // The section stays in the copy, so the canvas draws it open around its steps.
    expect(result.current.workflow?.steps.some((step) => step.name === name)).toBe(true);
    // The layout changes under the viewport, so the key must change too.
    expect(result.current.lodKey).not.toBe(keyFolded);

    act(() => result.current.toggleVirtualSection(name));
    expect(result.current.virtualSectionNames.has(name)).toBe(true);
    expect(result.current.lodKey).toBe(keyFolded);
  });

  it('starts folded again at another level', async () => {
    const { result } = await foldedHook();
    const [name] = [...result.current.virtualSectionNames];
    act(() => result.current.toggleVirtualSection(name));

    act(() => result.current.onZoomEnd(1));
    expect(result.current.level).toBe(0);
    act(() => result.current.onZoomEnd(0.5));
    expect(result.current.level).toBe(1);
    expect(result.current.virtualSectionNames.has(name)).toBe(true);
  });
});
