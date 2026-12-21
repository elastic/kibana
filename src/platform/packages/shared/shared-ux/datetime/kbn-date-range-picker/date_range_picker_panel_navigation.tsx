/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, {
  createContext,
  useContext,
  useState,
  useMemo,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  type PropsWithChildren,
} from 'react';

import type { IconType } from '@elastic/eui';

import { FOCUSABLE_SELECTOR } from './constants';

/** Metadata describing a navigable panel inside the date range picker dialog. */
export interface DateRangePickerPanelDescriptor {
  /** Unique panel identifier, used for navigation */
  id: string;
  /** Title shown in panel header or navigation button */
  title: string;
  /** Icon type passed to `EuiIcon` for the panel navigation item */
  icon?: IconType;
}

/** Context value exposed via `useDateRangePickerPanelNavigation()`. */
export interface DateRangePickerPanelNavigationContextValue {
  /** Id of the currently visible panel */
  activePanelId: string;
  /** Descriptors for all registered panels */
  panelDescriptors: DateRangePickerPanelDescriptor[];
  /** Push a panel onto the history stack and navigate to it */
  navigateTo: (panelId: string) => void;
  /** Pop back to the previous panel and navigate back */
  goBack: () => void;
  /** Whether there is a previous panel to go back to */
  canGoBack: boolean;
}

const PanelNavigationContext = createContext<DateRangePickerPanelNavigationContextValue | null>(
  null
);

/**
 * Hook to access panel navigation inside the date range picker dialog.
 * Must be used within a `DateRangePickerPanelNavigationProvider`.
 */
export function useDateRangePickerPanelNavigation(): DateRangePickerPanelNavigationContextValue {
  const context = useContext(PanelNavigationContext);
  if (!context) {
    throw new Error(
      'useDateRangePickerPanelNavigation must be used within a DateRangePickerPanelNavigationProvider'
    );
  }
  return context;
}

interface DateRangePickerPanelNavigationProviderProps {
  /** Root panel id: shown on mount unless `initialPanelId` is set, and where going back ends */
  defaultPanelId: string;
  /**
   * Panel id to show on mount instead of `defaultPanelId`, with `defaultPanelId`
   * beneath it so going back leads there. Only read on mount.
   */
  initialPanelId?: string;
  /** Called with the active panel id on mount and whenever it changes */
  onActivePanelChange?: (panelId: string) => void;
  /** Descriptors for all panels available for navigation */
  panelDescriptors: DateRangePickerPanelDescriptor[];
}

/**
 * Provider that manages panel navigation state via a history stack.
 * The history is lost when unmounted (e.g. popover close), so it starts again
 * from `initialPanelId`, or `defaultPanelId`, on the next mount.
 */
export function DateRangePickerPanelNavigationProvider({
  defaultPanelId,
  initialPanelId,
  onActivePanelChange,
  panelDescriptors,
  children,
}: PropsWithChildren<DateRangePickerPanelNavigationProviderProps>) {
  const [history, setHistory] = useState<string[]>(() =>
    initialPanelId && initialPanelId !== defaultPanelId
      ? [defaultPanelId, initialPanelId]
      : [defaultPanelId]
  );

  const activePanelId = history[history.length - 1];

  useEffect(() => {
    onActivePanelChange?.(activePanelId);
  }, [activePanelId, onActivePanelChange]);

  const navigateTo = useCallback((panelId: string) => {
    setHistory((prev) => [...prev, panelId]);
  }, []);

  const goBack = useCallback(() => {
    setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  const canGoBack = history.length > 1;

  const contextValue = useMemo<DateRangePickerPanelNavigationContextValue>(
    () => ({
      activePanelId,
      panelDescriptors,
      navigateTo,
      goBack,
      canGoBack,
    }),
    [activePanelId, panelDescriptors, navigateTo, goBack, canGoBack]
  );

  return (
    <PanelNavigationContext.Provider value={contextValue}>
      {children}
    </PanelNavigationContext.Provider>
  );
}

interface DateRangePickerPanelProps {
  /** Panel identifier; children render only when this matches the active panel */
  id: string;
}

/**
 * Gate component that renders its children only when the panel is active.
 * Moves focus into the panel when navigating to it, and back to the element
 * keyboard users last interacted with when they return to it.
 *
 * Use inside a `DateRangePickerPanelNavigationProvider`.
 */
export function DateRangePickerPanel({
  id,
  children,
}: PropsWithChildren<DateRangePickerPanelProps>) {
  const { activePanelId } = useDateRangePickerPanelNavigation();
  const isActive = activePanelId === id;
  const containerRef = useFocusRestore(isActive);

  if (!isActive) {
    return null;
  }

  return (
    <div ref={containerRef} data-test-subj={`dateRangePickerPanel-${id}`}>
      {children}
    </div>
  );
}

/**
 * Saves the index of the focused element when `isActive` becomes false,
 * and restores focus to that index when `isActive` becomes true again.
 * With nothing saved, such as on a first visit, focus moves to the first
 * focusable element instead of being lost when the previous panel unmounts.
 * The panel shown when the dialog opens is left alone, so the dialog's own
 * initial focus wins.
 *
 * Focus is captured during the render phase (before React commits DOM
 * changes) so the previous container and `document.activeElement` are
 * still valid. Restoration runs in a layout effect before paint.
 *
 * @returns A ref to attach to the container element.
 */
function useFocusRestore(isActive: boolean) {
  const containerRef = useRef<HTMLDivElement>(null);
  const focusedIndexRef = useRef(-1);
  const wasActiveRef = useRef(false);
  const prevIsActiveRef = useRef(isActive);

  if (wasActiveRef.current && !isActive && containerRef.current) {
    const focusables = containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    const activeElement = document.activeElement;
    focusedIndexRef.current =
      activeElement instanceof HTMLElement ? Array.from(focusables).indexOf(activeElement) : -1;
  }
  wasActiveRef.current = isActive;

  useLayoutEffect(() => {
    const becameActive = isActive && !prevIsActiveRef.current;
    prevIsActiveRef.current = isActive;

    if (!becameActive) return;
    const container = containerRef.current;
    if (!container) return;

    const idx = Math.max(focusedIndexRef.current, 0);
    focusedIndexRef.current = -1;

    const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    const target = focusables[Math.min(idx, focusables.length - 1)];
    if (target) {
      target.focus();
    }
  }, [isActive]);

  return containerRef;
}
