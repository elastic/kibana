/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useLayoutEffect, useRef, useState } from 'react';
import type { SavedViewScope } from '../../common/saved_views';

/** A toolbar without saved views: the mobile Network tab's, whose KQL query views don't keep yet. */
/** The tabs whose filters can't be saved as a view. */
export const UNSAVED_VIEW_TABS = ['mobileNetwork', 'journeys'] as const;

export type UnsavedViewTab = (typeof UNSAVED_VIEW_TABS)[number];

export const isUnsavedViewTab = (tab: string): tab is UnsavedViewTab =>
  UNSAVED_VIEW_TABS.some((unsaved) => unsaved === tab);

export type FilterFlyoutTab = SavedViewScope | 'scorecard' | UnsavedViewTab;

/** Restore the unfiltered list's position even when its options arrive after the flyout opens. */
export const useFilterScroll = (tab: FilterFlyoutTab, searching: boolean) => {
  const [container, scrollContainerRef] = useState<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!container) return;
    if (searching) {
      container.scrollTop = 0;
      return;
    }

    const key = `xpack.digitalExperience.filters.${tab}.scrollTop`;
    let position: number;
    try {
      const saved = Number(sessionStorage.getItem(key));
      position = Number.isFinite(saved) && saved > 0 ? saved : 0;
    } catch {
      return;
    }

    let observer: ResizeObserver | undefined;
    let restored = 0;
    const restore = () => {
      container.scrollTop = position;
      restored = container.scrollTop;
      if (restored >= position - 1) observer?.disconnect();
    };
    restore();
    if (restored < position - 1 && contentRef.current && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(restore);
      observer.observe(contentRef.current);
    }

    const onScroll = () => {
      if (container.scrollTop === restored) return;
      observer?.disconnect();
      position = container.scrollTop;
      restored = position;
    };
    const save = () => {
      try {
        sessionStorage.setItem(key, String(position));
      } catch {
        // Storage may be unavailable in private browsing.
      }
    };
    container.addEventListener('scroll', onScroll);
    window.addEventListener('pagehide', save);
    return () => {
      observer?.disconnect();
      container.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [container, tab, searching]);

  return { scrollContainerRef, contentRef };
};
