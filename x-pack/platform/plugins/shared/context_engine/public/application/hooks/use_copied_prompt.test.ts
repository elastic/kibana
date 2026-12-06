/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useCopiedPrompt } from './use_copied_prompt';

describe('useCopiedPrompt', () => {
  it('is not copied until marked', () => {
    const { result } = renderHook(() => useCopiedPrompt('never-copied'));

    expect(result.current.hasCopied).toBe(false);
  });

  it('tells every user of the same AI index about the copy', () => {
    const { result: first } = renderHook(() => useCopiedPrompt('shared-index'));
    const { result: second } = renderHook(() => useCopiedPrompt('shared-index'));

    act(() => first.current.markCopied());

    expect(first.current.hasCopied).toBe(true);
    expect(second.current.hasCopied).toBe(true);
  });

  it('remembers the copy after the component is gone', () => {
    const { result, unmount } = renderHook(() => useCopiedPrompt('remembered-index'));
    act(() => result.current.markCopied());
    unmount();

    const { result: again } = renderHook(() => useCopiedPrompt('remembered-index'));

    expect(again.current.hasCopied).toBe(true);
  });

  it('keeps each AI index separate', () => {
    const { result: copied } = renderHook(() => useCopiedPrompt('copied-index'));
    const { result: other } = renderHook(() => useCopiedPrompt('other-index'));

    act(() => copied.current.markCopied());

    expect(other.current.hasCopied).toBe(false);
  });
});
