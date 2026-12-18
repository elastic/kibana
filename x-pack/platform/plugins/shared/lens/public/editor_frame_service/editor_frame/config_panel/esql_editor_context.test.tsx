/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import {
  ESQLEditorContext,
  createResultsAccordionStore,
  useResultsAccordionState,
} from './esql_editor_context';

describe('createResultsAccordionStore', () => {
  it('notifies subscribers only when the value changes, until they unsubscribe', () => {
    const store = createResultsAccordionStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);

    store.set(true);
    store.set(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get()).toBe(true);

    unsubscribe();
    store.set(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('useResultsAccordionState', () => {
  it('keeps its own state when there is no editor context', () => {
    const { result } = renderHook(() => useResultsAccordionState());
    expect(result.current[0]).toBe(false);

    act(() => result.current[1](true));

    expect(result.current[0]).toBe(true);
  });

  it('reads and writes the state of the editor context', () => {
    const resultsAccordion = createResultsAccordionStore();
    const wrapper = ({ children }: PropsWithChildren) => (
      <ESQLEditorContext.Provider
        value={{ editorHeightRef: { current: undefined }, resultsAccordion }}
      >
        {children}
      </ESQLEditorContext.Provider>
    );
    const { result } = renderHook(() => useResultsAccordionState(), { wrapper });
    expect(result.current[0]).toBe(false);

    act(() => result.current[1](true));

    expect(result.current[0]).toBe(true);
    expect(resultsAccordion.get()).toBe(true);
  });

  it('does not re-render the component providing the context when the state changes', () => {
    let providerRenders = 0;
    const Provider = ({ children }: PropsWithChildren) => {
      providerRenders += 1;
      const editorHeightRef = useRef<number | undefined>(undefined);
      const [resultsAccordion] = useState(createResultsAccordionStore);
      const value = useMemo(() => ({ editorHeightRef, resultsAccordion }), [resultsAccordion]);
      return <ESQLEditorContext.Provider value={value}>{children}</ESQLEditorContext.Provider>;
    };
    const Toggle = () => {
      const [isOpen, setIsOpen] = useResultsAccordionState();
      return <button onClick={() => setIsOpen(!isOpen)}>{isOpen ? 'open' : 'closed'}</button>;
    };
    render(
      <Provider>
        <Toggle />
      </Provider>
    );

    act(() => screen.getByRole('button').click());

    expect(screen.getByRole('button')).toHaveTextContent('open');
    expect(providerRenders).toBe(1);
  });
});
