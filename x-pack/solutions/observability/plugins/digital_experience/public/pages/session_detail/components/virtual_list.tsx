/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useVirtualizer, useWindowVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { scrollContainerOf } from '../utils/journey_navigation';

/** A card closed, as it measures, which the list is sized by until it has measured the real ones. */
const ESTIMATED_ITEM_HEIGHT_PX = 92;
/** Items drawn beyond the screen, so that a scroll does not show gaps before they are measured. */
const OVERSCAN_ITEMS = 6;
/** The space between items, which each carries so that it is measured with it. */
export const VIRTUAL_ITEM_GAP_PX = 16;

const SETTLE_INTERVAL_MS = 80;
const MAX_SETTLE_ATTEMPTS = 12;

export interface VirtualScrollRequest {
  /** The position in the list to bring to the top of the page, or to its end. */
  position: number;
  align: 'start' | 'end';
  /** Changes with every request, so that asking for the same position again scrolls again. */
  nonce: number;
}

interface VirtualListProps {
  count: number;
  /** The item at a position; its first element must be the one that sets its own scroll margin. */
  renderItem: (position: number) => ReactNode;
  scrollRequest: VirtualScrollRequest | null;
}

/** The items the virtualizer has in range, each as tall as it measures, in a box as tall as them all. */
function VirtualItems<TScrollElement extends Element | Window>({
  virtualizer,
  renderItem,
  scrollRequest,
}: VirtualListProps & { virtualizer: Virtualizer<TScrollElement, Element> }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!scrollRequest) {
      return;
    }
    // Brings the item into range, then lets the browser line it up under what sticks above, as
    // the item's own scroll margin says: the virtualizer does not know what sticks.
    const { position, align } = scrollRequest;
    virtualizer.scrollToIndex(position, { align });
    // The items above are measured as they are drawn, and move what is below them: the item is
    // lined up again until it stops moving.
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastTop = NaN;
    let attempts = 0;
    const settle = () => {
      if (cancelled) {
        return;
      }
      const item = container.current?.querySelector(
        `[data-index="${position}"]`
      )?.firstElementChild;
      if (item) {
        item.scrollIntoView({ block: align });
        const { top } = item.getBoundingClientRect();
        if (Math.abs(top - lastTop) < 1) {
          return;
        }
        lastTop = top;
      }
      if (attempts++ < MAX_SETTLE_ATTEMPTS) {
        timer = setTimeout(settle, SETTLE_INTERVAL_MS);
      }
    };
    timer = setTimeout(settle, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // The virtualizer is the same one for the life of the list: only a new request scrolls.
  }, [scrollRequest, virtualizer]);

  const { scrollMargin } = virtualizer.options;
  return (
    <div
      ref={container}
      data-test-subj="digitalExperienceVirtualJourney"
      style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
    >
      {virtualizer.getVirtualItems().map((item) => (
        <div
          key={item.key}
          data-index={item.index}
          ref={virtualizer.measureElement}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            paddingBottom: VIRTUAL_ITEM_GAP_PX,
            transform: `translateY(${item.start - scrollMargin}px)`,
          }}
        >
          {renderItem(item.index)}
        </div>
      ))}
    </div>
  );
}

function ElementVirtualList({
  scrollElement,
  scrollMargin,
  ...props
}: VirtualListProps & { scrollElement: HTMLElement; scrollMargin: number }) {
  const virtualizer = useVirtualizer<HTMLElement, Element>({
    count: props.count,
    getScrollElement: () => scrollElement,
    estimateSize: () => ESTIMATED_ITEM_HEIGHT_PX + VIRTUAL_ITEM_GAP_PX,
    overscan: OVERSCAN_ITEMS,
    scrollMargin,
  });
  return <VirtualItems virtualizer={virtualizer} {...props} />;
}

function WindowVirtualList({
  scrollMargin,
  ...props
}: VirtualListProps & { scrollMargin: number }) {
  const virtualizer = useWindowVirtualizer<Element>({
    count: props.count,
    estimateSize: () => ESTIMATED_ITEM_HEIGHT_PX + VIRTUAL_ITEM_GAP_PX,
    overscan: OVERSCAN_ITEMS,
    scrollMargin,
  });
  return <VirtualItems virtualizer={virtualizer} {...props} />;
}

/** How far the list starts from the top of what scrolls: its container, or the window. */
const offsetIn = (list: HTMLElement, scroller: HTMLElement | null): number => {
  const top = list.getBoundingClientRect().top;
  return scroller
    ? top - scroller.getBoundingClientRect().top + scroller.scrollTop
    : top + window.scrollY;
};

/**
 * A long list that draws only the items near the screen, with the page scrolling as one: its
 * items are as tall as they are, and open and close. It scrolls inside the container the app
 * scrolls in, or the window where the layout has none.
 */
export function VirtualList(props: VirtualListProps) {
  const list = useRef<HTMLDivElement>(null);
  // Not known until the list is in the page; undefined until then, null for the window.
  const [scroller, setScroller] = useState<HTMLElement | null | undefined>(undefined);
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    if (list.current) {
      setScroller(scrollContainerOf(list.current));
    }
  }, []);

  // What is above the list can change its height, so the offset is read again as what holds the
  // list resizes, and as the window does.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || scroller === undefined) {
      return;
    }
    const measure = () => {
      const offset = Math.round(offsetIn(element, scroller));
      setScrollMargin((previous) => (Math.abs(offset - previous) > 1 ? offset : previous));
    };
    measure();
    window.addEventListener('resize', measure);
    const observer =
      typeof ResizeObserver === 'undefined' || !element.parentElement
        ? undefined
        : new ResizeObserver(measure);
    if (element.parentElement) {
      observer?.observe(element.parentElement);
    }
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [scroller, props.count]);

  return (
    <div ref={list}>
      {scroller === undefined ? null : scroller ? (
        <ElementVirtualList scrollElement={scroller} scrollMargin={scrollMargin} {...props} />
      ) : (
        <WindowVirtualList scrollMargin={scrollMargin} {...props} />
      )}
    </div>
  );
}
