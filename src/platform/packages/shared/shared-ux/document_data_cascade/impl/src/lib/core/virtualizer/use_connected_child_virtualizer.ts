/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { createVirtualizerApi } from './virtualizer_api';
import { areSameRows, scrollToChildItem } from './utils';
import type {
  ChildConnectionHandle,
  ChildVirtualizerController,
  UseConnectedChildVirtualizerOptions,
  UseConnectedChildVirtualizerResult,
  VirtualizerInstanceType,
  VirtualizerItem,
} from './types';

/**
 * How long the position a restoration scrolls to has to stay unchanged before the restoration is finished.
 * The position keeps moving while the rows above the restored one are measured and the surrounding layout
 * settles; whether a row has been measured can't be used as the signal, a measurement that matches the
 * estimate is indistinguishable from none.
 */
export const RESTORATION_SETTLE_MS = 200;

/** Upper bound for a restoration whose position never stops moving, the cascade stays hidden until it ends. */
export const RESTORATION_TIMEOUT_MS = 2000;

/**
 * Subscribes to a value derived from the child virtualizer controller. The selector is read on every
 * notification, so it has to return a primitive or a value that is stable while nothing changed.
 */
export const useControllerValue = <T>(
  controller: ChildVirtualizerController,
  selector: (controller: ChildVirtualizerController) => T,
  serverValue: T
): T =>
  useSyncExternalStore(
    controller.subscribe,
    () => selector(controller),
    () => serverValue
  );

/**
 * Connects an independently measured list to the cascade's shared scroll container. The `cellId` identifies
 * the cascade cell the list renders in, an optional `connectionId` the view of the cell's content it is
 * (see `ConnectChildOptions`).
 */
export const useConnectedChildVirtualizer = <T extends VirtualizerItem>({
  controller,
  cellId,
  connectionId,
  rowIndex,
  rows,
  estimatedRowHeight = 65,
  overscan,
  scrollMarginOffset = 0,
  scrollPaddingStart = 0,
  scrollPaddingEnd = 0,
  privateScrollElement,
  measurementKey = '',
}: UseConnectedChildVirtualizerOptions<T>): UseConnectedChildVirtualizerResult => {
  const isActive = useControllerValue(controller, (c) => c.shouldActivate(cellId), false);
  const isDetached = useControllerValue(controller, (c) => c.isDetached(cellId), false);
  const restoreAnchor = useControllerValue<number | null>(
    controller,
    (c) => c.getRestoreAnchor(cellId, connectionId),
    null
  );
  const rootScrollMargin = useControllerValue(
    controller,
    (c) => c.getScrollMarginForRow(rowIndex),
    0
  );

  const connectionRef = useRef<ChildConnectionHandle | null>(null);
  const lastAttachedOffset = useRef(controller.getInitialOffset());
  const layoutKey = `${measurementKey}:${isDetached}`;

  const initialMeasurementsCache = useMemo(
    () => controller.getMeasurements(cellId, rows, layoutKey, connectionId),
    [controller, cellId, connectionId, rows, layoutKey]
  );

  const handle = useMemo<UseConnectedChildVirtualizerResult['handle']>(
    () => ({
      detachScrollElement: () => {
        if (privateScrollElement?.current) connectionRef.current?.detachScrollElement();
      },
      reattachScrollElement: () => connectionRef.current?.reattachScrollElement(),
    }),
    [privateScrollElement]
  );

  const rowIndexRef = useRef(rowIndex);
  rowIndexRef.current = rowIndex;

  const wasDetached = useRef(isDetached);

  const reportState = useCallback(
    (instance: VirtualizerInstanceType) => {
      if (!isActive) return;

      if (!isDetached && !wasDetached.current) {
        lastAttachedOffset.current = instance.scrollOffset ?? 0;
      }

      // the item right below the sticky header, and how far into it the header's bottom edge sits
      const anchorOffset = (instance.scrollOffset ?? 0) + (isDetached ? 0 : scrollPaddingStart);
      const anchorItem = instance.getVirtualItemForOffset(anchorOffset);

      connectionRef.current?.reportState({
        scrollOffset: instance.scrollOffset ?? 0,
        range: instance.range
          ? { startIndex: instance.range.startIndex, endIndex: instance.range.endIndex }
          : null,
        totalSize: instance.getTotalSize(),
        totalItemCount: rows.length,
        scrollAnchorItemIndex: anchorItem?.index ?? null,
        scrollAnchorItemOffset: anchorItem ? anchorOffset - anchorItem.start : null,
        hasStabilized: restoreAnchor === null,
      });
    },
    [rows.length, isActive, isDetached, restoreAnchor, scrollPaddingStart]
  );

  const getScrollElement = useCallback(
    () =>
      isDetached && privateScrollElement?.current
        ? privateScrollElement.current
        : isActive
          ? controller.getScrollElement()
          : null,
    [isDetached, privateScrollElement, controller, isActive]
  );

  const getItemKey = useCallback((index: number) => rows[index].id, [rows]);

  const instance = useVirtualizer({
    count: isActive ? rows.length : 0,
    estimateSize: () => estimatedRowHeight,
    getItemKey,
    getScrollElement,
    overscan,
    scrollMargin: isDetached ? 0 : rootScrollMargin + scrollMarginOffset,
    scrollPaddingStart: isDetached ? 0 : scrollPaddingStart,
    scrollPaddingEnd: isDetached ? 0 : scrollPaddingEnd,
    // The virtualizer scrolls its scroll element to this offset when it attaches to it: the cascade's scroll
    // element stays where it is, whereas the private one of a view that connects while the cell is detached
    // (e.g. a view swapped in while in full screen mode) starts at the top
    initialOffset: () => (isDetached ? 0 : controller.getInitialOffset()),
    initialMeasurementsCache,
    onChange: reportState,
  });

  // Connects in a layout effect, so the connection exists before the first frame of this connection
  // is painted. It is released in a passive cleanup, which React runs after the layout effects of the
  // same commit: a connection that replaces this one for the cell (e.g. an alternate view of the cell's
  // content) is thereby registered before this one goes away, and takes over from it.
  useLayoutEffect(() => {
    connectionRef.current = controller.connect(cellId, rowIndexRef.current, {
      connectionId,
      cancelScroll: instance.cancelScroll,
    });
  }, [controller, cellId, connectionId, instance]);

  useEffect(() => {
    const connection = connectionRef.current;
    return () => {
      connection?.disconnect();
      if (connectionRef.current === connection) connectionRef.current = null;
    };
  }, [controller, cellId, connectionId, instance]);

  // useLayoutEffect(() => connectionRef.current?.reportState({ rowIndex }), [rowIndex]);

  const measure = useCallback(() => {
    // `measure` only drops the sizes it has cached, so the rows that are rendered are read again straight away
    instance.measure();
    instance.elementsCache.forEach((element) => {
      if (element.isConnected) instance.measureElement(element);
    });
  }, [instance]);

  const previousLayout = useRef({ rows, layoutKey });
  useLayoutEffect(() => {
    const previous = previousLayout.current;
    if (!areSameRows(previous.rows, rows) || previous.layoutKey !== layoutKey) measure();
    previousLayout.current = { rows, layoutKey };
  }, [measure, rows, layoutKey]);

  useLayoutEffect(() => {
    if (wasDetached.current === isDetached) return;
    instance.cancelScroll();
    instance.scrollToOffset(isDetached ? 0 : lastAttachedOffset.current);
    wasDetached.current = isDetached;
  }, [instance, isDetached]);

  const restoration = useRef<{
    offset?: number;
    deadline?: number;
    settleTimer?: ReturnType<typeof setTimeout>;
  }>({});
  useLayoutEffect(() => {
    if (restoreAnchor === null || !isActive || isDetached) return;
    if (restoreAnchor < 0 || restoreAnchor >= rows.length) {
      controller.finishRestoration(cellId);
      return;
    }
    instance.getTotalSize();
    const item = instance.measurementsCache[restoreAnchor];
    if (!item) return;
    const offset =
      item.start - scrollPaddingStart + controller.getPersistedAnchorOffset(cellId, connectionId);
    if (restoration.current.offset === offset) return;

    controller.cancelRootScroll();
    instance.scrollToOffset(offset, { align: 'start', behavior: 'auto' });
    restoration.current.offset = offset;

    // The position moved, so the wait for it to settle starts over, without ever going past the deadline
    const now = Date.now();
    restoration.current.deadline ??= now + RESTORATION_TIMEOUT_MS;
    clearTimeout(restoration.current.settleTimer);
    restoration.current.settleTimer = setTimeout(
      () => controller.finishRestoration(cellId),
      Math.min(RESTORATION_SETTLE_MS, restoration.current.deadline - now)
    );
  });

  useEffect(() => {
    const pending = restoration.current;
    return () => clearTimeout(pending.settleTimer);
  }, []);

  useLayoutEffect(() => {
    reportState(instance);
    return () => {
      if (isActive) {
        controller.saveMeasurements(
          cellId,
          { rows, layoutKey, items: instance.takeSnapshot() },
          connectionId
        );
      }
    };
  }, [instance, reportState, controller, cellId, connectionId, rows, layoutKey, isActive]);

  instance.shouldAdjustScrollPositionOnItemSizeChange = (item) =>
    restoreAnchor === null && item.start < (instance.scrollOffset ?? 0);

  const virtualizer = useMemo(() => {
    const scrollToIndex: VirtualizerInstanceType['scrollToIndex'] = (index, options) => {
      controller.finishRestoration();
      controller.cancelRootScroll();
      if (isDetached) instance.scrollToIndex(index, options);
      else scrollToChildItem(instance, index, options);
    };
    // assigned onto the api rather than spread with it, so that its getters keep reading the live instance
    return Object.assign(createVirtualizerApi(instance), { measure, scrollToIndex });
  }, [instance, controller, isDetached, measure]);

  return useMemo(() => ({ virtualizer, handle, isDetached }), [virtualizer, handle, isDetached]);
};
