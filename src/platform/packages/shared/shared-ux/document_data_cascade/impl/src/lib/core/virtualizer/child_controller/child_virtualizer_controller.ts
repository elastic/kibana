/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ChildMeasurements,
  ChildVirtualizerController,
  ConnectedChildState,
  CreateChildVirtualizerControllerOptions,
  PersistedChildAnchor,
} from '../types';
import { areSameRows } from '../utils';

/** The connection id of a cell's content when it connects without naming a view. */
export const DEFAULT_CONNECTION_ID = 'default';

/** What a cell keeps for one view of its content, across the connections of that view. */
interface ConnectionEntry {
  /**
   * This is the target restoration anchor index for this view, on any remount of the document.
   */
  persistedAnchor: number | null;
  /**
   * Pixel offset within the persisted anchor item.
   */
  persistedAnchorOffset?: number;
  measurements?: ChildMeasurements;
}

interface CellEntry {
  /**
   * The views the cell's content has connected through, keyed by connection id.
   */
  connections: Map<string, ConnectionEntry>;
  /**
   * Set when the current connection replaced another view of the cell, so that its persisted anchor is
   * restored although the cascade itself is not restoring.
   */
  restoreOnConnect?: boolean;
  /**
   * This is the current state of the cell's content, including the current scroll anchor item index of
   * the view it is connected through.
   */
  state?: ConnectedChildState;
  /**
   * The cell's current connection, the only one that may report state, detach or disconnect.
   */
  handle?: {
    token: symbol;
    connectionId: string;
    cancelScroll?: () => void;
  };
}

const createDefaultChildState = (cellId: string, rowIndex: number): ConnectedChildState => ({
  cellId,
  connectionId: DEFAULT_CONNECTION_ID,
  rowIndex,
  scrollOffset: 0,
  range: null,
  totalSize: 0,
  totalItemCount: 0,
  scrollAnchorItemIndex: null,
  scrollAnchorItemOffset: null,
  isDetached: false,
  hasStabilized: false,
});

const hasPersistedAnchor = (cell: CellEntry | undefined) =>
  cell !== undefined &&
  Array.from(cell.connections.values()).some(({ persistedAnchor }) => persistedAnchor !== null);

/** Coordinates child mounts, measurements, and the single saved document anchor. */
export const createChildVirtualizerController = ({
  getRootVirtualizer,
  initialPersistedAnchors,
  initialRestorationCellId,
}: CreateChildVirtualizerControllerOptions): ChildVirtualizerController => {
  const controlledChildren = new Map<string, CellEntry>();
  const enqueuedCells = new Map<string, symbol>();
  const activatedCells = new Set<string>();
  const rowsAwaitingMeasurement = new Set<number>();
  const rowsToMeasure = new Set<number>();
  const listeners = new Set<() => void>();
  let restoringCellId = initialRestorationCellId;
  let rootStable = false;
  // number of cells that are currently enqueued or connected, the controller has nothing to coordinate without one
  let registeredChildCount = 0;
  let staggerRafId: number | null = null;
  let stateUpdateRafId: number | null = null;
  let measureRafId: number | null = null;

  const getOrCreateCell = (cellId: string): CellEntry => {
    let cell = controlledChildren.get(cellId);
    if (!cell) {
      cell = { connections: new Map() };
      controlledChildren.set(cellId, cell);
    }
    return cell;
  };

  const getOrCreateConnection = (cellId: string, connectionId: string): ConnectionEntry => {
    const cell = getOrCreateCell(cellId);
    let connection = cell.connections.get(connectionId);
    if (!connection) {
      connection = { persistedAnchor: null };
      cell.connections.set(connectionId, connection);
    }
    return connection;
  };

  const getConnection = (cellId: string, connectionId: string) =>
    controlledChildren.get(cellId)?.connections.get(connectionId);

  for (const [cellId, anchors] of Object.entries(initialPersistedAnchors ?? {})) {
    for (const [connectionId, { index, offset }] of Object.entries(anchors)) {
      const connection = getOrCreateConnection(cellId, connectionId);
      connection.persistedAnchor = index;
      connection.persistedAnchorOffset = offset;
    }
  }

  if (restoringCellId && !hasPersistedAnchor(controlledChildren.get(restoringCellId))) {
    restoringCellId = undefined;
  }

  const getConnectedChildren: ChildVirtualizerController['getConnectedChildren'] = () => {
    const children = new Map<string, ConnectedChildState>();
    for (const [cellId, { state }] of controlledChildren) {
      if (state) children.set(cellId, state);
    }
    return children;
  };

  const releaseChild = (cellId: string) => {
    const cell = controlledChildren.get(cellId);
    if (enqueuedCells.has(cellId) || cell?.handle) return;
    activatedCells.delete(cellId);
    if (!cell) return;
    if (cell.state) registeredChildCount -= 1;
    cell.state = undefined;
    for (const [connectionId, { persistedAnchor, measurements }] of cell.connections) {
      if (persistedAnchor === null && !measurements) cell.connections.delete(connectionId);
    }
    if (cell.connections.size === 0) controlledChildren.delete(cellId);
  };

  /** Keeps the live anchor of the cell's current view, so that the view resumes there when it connects again. */
  const persistLiveAnchor = ({ state, handle }: CellEntry) => {
    if (!state || !handle || state.scrollAnchorItemIndex === null || state.isDetached) return;
    const connection = getOrCreateConnection(state.cellId, handle.connectionId);
    connection.persistedAnchor = state.scrollAnchorItemIndex;
    connection.persistedAnchorOffset = state.scrollAnchorItemOffset ?? undefined;
  };

  const notifyListeners = () => listeners.forEach((listener) => listener());

  const scheduleStateUpdateNotification = () => {
    if (stateUpdateRafId !== null) return;
    stateUpdateRafId = requestAnimationFrame(() => {
      stateUpdateRafId = null;
      notifyListeners();
    });
  };

  // The root's resize observer only measures a row again when its size changes, so a row whose connected
  // content was replaced by content of the same height would await its measurement forever (see
  // `getRowsAwaitingMeasurement`): the rows are measured explicitly once their content has rendered.
  const awaitRootMeasurement = (rowIndex: number) => {
    rowsAwaitingMeasurement.add(rowIndex);
    rowsToMeasure.add(rowIndex);
    if (measureRafId !== null) return;
    measureRafId = requestAnimationFrame(() => {
      measureRafId = null;
      const root = getRootVirtualizer();
      const rowIndexes = Array.from(rowsToMeasure);
      rowsToMeasure.clear();
      if (!root) return;
      for (const index of rowIndexes) {
        // the row may have left the cascade since (e.g. its group collapsed), there is nothing to measure then
        if (index >= root.options.count) continue;
        const element = root.elementsCache.get(root.options.getItemKey(index));
        if (element?.isConnected) {
          root.resizeItem(index, root.options.measureElement(element, undefined, root));
        }
      }
    });
  };

  const getRowDistance = (child: ConnectedChildState): number => {
    if (child.cellId === restoringCellId) return -1;
    const root = getRootVirtualizer();
    const item = root?.measurementsCache[child.rowIndex];
    if (!root || !item) return Infinity;
    const viewportCenter = (root.scrollOffset ?? 0) + (root.scrollElement?.clientHeight ?? 0) / 2;
    return Math.abs(item.start + item.size / 2 - viewportCenter);
  };

  const getChildrenPendingActivation = () => {
    const pending: ConnectedChildState[] = [];
    for (const [cellId, { state }] of controlledChildren) {
      if (state && !activatedCells.has(cellId)) pending.push(state);
    }
    return pending;
  };

  const findChildState = (predicate: (state: ConnectedChildState, cell: CellEntry) => boolean) => {
    for (const cell of controlledChildren.values()) {
      if (cell.state && predicate(cell.state, cell)) return cell.state;
    }
  };

  const hasAttachedChildForRow: ChildVirtualizerController['hasAttachedChildForRow'] = (rowIndex) =>
    findChildState(
      (state, { handle }) =>
        handle !== undefined && state.rowIndex === rowIndex && !state.isDetached
    ) !== undefined;

  const scheduleActivation = () => {
    if (!rootStable || staggerRafId !== null) return;
    if (getChildrenPendingActivation().length === 0) return;
    staggerRafId = requestAnimationFrame(() => {
      staggerRafId = null;
      // Re-read the queue: rows can move or unmount between animation frames.
      const next = getChildrenPendingActivation().sort(
        (left, right) => getRowDistance(left) - getRowDistance(right)
      )[0];

      if (next) {
        activatedCells.add(next.cellId);
        notifyListeners();
        scheduleActivation();
      }
    });
  };

  const register = (cellId: string, rowIndex: number) => {
    const cell = getOrCreateCell(cellId);
    if (!cell.state) registeredChildCount += 1;
    cell.state = {
      ...(cell.state ?? createDefaultChildState(cellId, rowIndex)),
      rowIndex,
    };

    if (rootStable && hasPersistedAnchor(cell)) {
      activatedCells.add(cellId);
    }

    scheduleActivation();
    return cell;
  };

  const finishRestoration: ChildVirtualizerController['finishRestoration'] = (cellId) => {
    let finished = false;

    for (const [childCellId, cell] of controlledChildren) {
      if (cell.restoreOnConnect && (cellId === undefined || cellId === childCellId)) {
        cell.restoreOnConnect = false;
        cell.handle?.cancelScroll?.();
        finished = true;
      }
    }

    if (restoringCellId && (cellId === undefined || cellId === restoringCellId)) {
      controlledChildren.get(restoringCellId)?.handle?.cancelScroll?.();
      restoringCellId = undefined;
      getRootVirtualizer()?.cancelScroll();
      finished = true;
    }

    if (finished) notifyListeners();
  };

  const enqueue: ChildVirtualizerController['enqueue'] = (cellId, rowIndex) => {
    const token = Symbol(cellId);
    enqueuedCells.set(cellId, token);
    register(cellId, rowIndex);
    notifyListeners();

    return () => {
      if (enqueuedCells.get(cellId) !== token) return;
      enqueuedCells.delete(cellId);
      if (!controlledChildren.get(cellId)?.handle) {
        releaseChild(cellId);
        notifyListeners();
      }
    };
  };

  const getScrollMarginForRow: ChildVirtualizerController['getScrollMarginForRow'] = (rowIndex) =>
    getRootVirtualizer()?.measurementsCache[rowIndex]?.start ?? 0;

  const getScrollElement: ChildVirtualizerController['getScrollElement'] = () =>
    getRootVirtualizer()?.scrollElement ?? null;

  const getInitialOffset: ChildVirtualizerController['getInitialOffset'] = () =>
    getRootVirtualizer()?.scrollElement?.scrollTop ?? getRootVirtualizer()?.scrollOffset ?? 0;

  const connect: ChildVirtualizerController['connect'] = (
    cellId,
    rowIndex,
    { connectionId = DEFAULT_CONNECTION_ID, cancelScroll } = {}
  ) => {
    const cell = register(cellId, rowIndex);
    const connection = getOrCreateConnection(cellId, connectionId);
    const token = Symbol(cellId);
    // A connection replacing the cell's current one (e.g. an alternate view of the cell's content) takes
    // the cell over: its activation and detachment carry over, the replaced view keeps its position for
    // when it connects again, and the replacement restores its own (see `getRestoreAnchor`).
    const replaced = cell.handle;
    if (replaced) {
      persistLiveAnchor(cell);
      if (replaced.connectionId !== connectionId && connection.persistedAnchor !== null) {
        cell.restoreOnConnect = true;
      }
    }
    cell.handle = { token, connectionId, cancelScroll };
    const isSameView = cell.state?.connectionId === connectionId;
    cell.state = {
      ...(cell.state ?? createDefaultChildState(cellId, rowIndex)),
      connectionId,
      scrollAnchorItemIndex:
        (isSameView ? cell.state?.scrollAnchorItemIndex : null) ?? connection.persistedAnchor,
      scrollAnchorItemOffset:
        (isSameView ? cell.state?.scrollAnchorItemOffset : null) ??
        connection.persistedAnchorOffset ??
        null,
    };
    awaitRootMeasurement(rowIndex);
    // The cascade's viewport anchor cell restores through the view it connects with, there is nothing
    // left to restore when that view has no anchor (e.g. the anchor belongs to another view of the cell).
    if (restoringCellId === cellId && connection.persistedAnchor === null) {
      restoringCellId = undefined;
    }
    const isCurrentHandle = () => controlledChildren.get(cellId)?.handle?.token === token;
    notifyListeners();

    return {
      reportState(patch) {
        if (!isCurrentHandle()) return;
        const { state } = cell;
        if (!state) return;
        cell.state = { ...state, ...patch };
        scheduleStateUpdateNotification();
      },
      detachScrollElement() {
        if (!isCurrentHandle()) return;
        const { state } = cell;
        if (!state || state.isDetached) return;
        persistLiveAnchor(cell);
        cell.state = { ...state, isDetached: true };
        finishRestoration(cellId);
        notifyListeners();
      },
      reattachScrollElement() {
        if (!isCurrentHandle()) return;
        const { state } = cell;
        if (!state || !state.isDetached) return;
        awaitRootMeasurement(state.rowIndex);
        cell.state = { ...state, isDetached: false };
        notifyListeners();
      },
      disconnect() {
        if (!isCurrentHandle()) return;
        persistLiveAnchor(cell);
        cell.handle = undefined;
        cell.restoreOnConnect = false;
        if (!hasAttachedChildForRow(rowIndex)) {
          rowsAwaitingMeasurement.delete(rowIndex);
        }
        releaseChild(cellId);
        notifyListeners();
        scheduleActivation();
      },
    };
  };

  return {
    enqueue,
    connect,
    getScrollElement,
    getInitialOffset,
    getScrollMarginForRow,
    getConnectedChildren,
    isDetached: (cellId) => controlledChildren.get(cellId)?.state?.isDetached ?? false,
    isRowDetached: (rowIndex) =>
      findChildState((state) => state.rowIndex === rowIndex && state.isDetached) !== undefined,
    hasDetachedChild: () => findChildState((state) => state.isDetached) !== undefined,
    isReturningCell: (cellId) => hasPersistedAnchor(controlledChildren.get(cellId)),
    // A returning cell has nothing to wait for, so it is active from its first render and skips the stagger.
    shouldActivate: (cellId) =>
      rootStable &&
      (activatedCells.has(cellId) || hasPersistedAnchor(controlledChildren.get(cellId))),
    get isRestoring() {
      return restoringCellId !== undefined;
    },
    markRootStable() {
      rootStable = true;
      notifyListeners();
      scheduleActivation();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getPersistedAnchor: (cellId, connectionId = DEFAULT_CONNECTION_ID) =>
      getConnection(cellId, connectionId)?.persistedAnchor ?? null,
    getPersistedAnchorOffset: (cellId, connectionId = DEFAULT_CONNECTION_ID) =>
      getConnection(cellId, connectionId)?.persistedAnchorOffset ?? 0,
    getRetainedAnchors: () => {
      const retainedAnchors = new Map<string, Record<string, PersistedChildAnchor>>();
      for (const [cellId, { connections, state }] of controlledChildren) {
        for (const [connectionId, { persistedAnchor, persistedAnchorOffset }] of connections) {
          // the anchor of the view a registered cell is attached through is reported live instead
          if (
            persistedAnchor === null ||
            (state?.connectionId === connectionId && !state.isDetached)
          ) {
            continue;
          }
          const anchors = retainedAnchors.get(cellId) ?? {};
          anchors[connectionId] = { index: persistedAnchor, offset: persistedAnchorOffset };
          retainedAnchors.set(cellId, anchors);
        }
      }
      return retainedAnchors;
    },
    getRestoreAnchor: (cellId, connectionId = DEFAULT_CONNECTION_ID) => {
      const cell = controlledChildren.get(cellId);
      if (!rootStable || !cell || !(restoringCellId === cellId || cell.restoreOnConnect)) {
        return null;
      }
      // only the view the cell is currently connected through restores, the others are not shown
      if (cell.handle && cell.handle.connectionId !== connectionId) return null;
      return cell.connections.get(connectionId)?.persistedAnchor ?? null;
    },
    getRowsAwaitingMeasurement: () => Array.from(rowsAwaitingMeasurement),
    markRowMeasured: (rowIndex) => {
      rowsAwaitingMeasurement.delete(rowIndex);
    },
    finishRestoration,
    cancelRootScroll: () => getRootVirtualizer()?.cancelScroll(),
    // Only the registered children depend on the root's measurements (see `getScrollMarginForRow`), so a
    // change of the root is not worth a notification while there are none.
    notifyRootChange: () => {
      if (registeredChildCount > 0) scheduleStateUpdateNotification();
    },
    clearPersistedAnchor(cellId, connectionId) {
      const cell = controlledChildren.get(cellId);
      if (cell) {
        const connections =
          connectionId === undefined
            ? cell.connections.values()
            : [cell.connections.get(connectionId)];
        for (const connection of connections) {
          if (!connection) continue;
          connection.persistedAnchor = null;
          connection.persistedAnchorOffset = undefined;
          connection.measurements = undefined;
        }
        releaseChild(cellId);
      }
      // a view other than the one the cell is connected through has no restoration to finish
      if (
        connectionId === undefined ||
        !cell?.handle ||
        cell.handle.connectionId === connectionId
      ) {
        finishRestoration(cellId);
      }
    },
    hasAttachedChildForRow,
    getMeasurements(cellId, rows, layoutKey, connectionId = DEFAULT_CONNECTION_ID) {
      const cached = getConnection(cellId, connectionId)?.measurements;
      return cached?.layoutKey === layoutKey && areSameRows(cached.rows, rows) ? cached.items : [];
    },
    saveMeasurements(cellId, snapshot, connectionId = DEFAULT_CONNECTION_ID) {
      getOrCreateConnection(cellId, connectionId).measurements = snapshot;
    },
    destroy() {
      if (staggerRafId !== null) cancelAnimationFrame(staggerRafId);
      if (stateUpdateRafId !== null) cancelAnimationFrame(stateUpdateRafId);
      if (measureRafId !== null) cancelAnimationFrame(measureRafId);
      staggerRafId = null;
      stateUpdateRafId = null;
      measureRafId = null;
    },
  };
};
