/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useHistory } from 'react-router-dom';
import { getFlyoutManagerStore } from '@elastic/eui';
import { DOC_VIEWER_FLYOUT_HISTORY_KEY } from '@kbn/unified-doc-viewer';
import { encode } from '@kbn/rison';
import { createKbnUrlStateStorage } from '@kbn/kibana-utils-plugin/public';
import type { FlyoutDescriptor, FlyoutV2UrlParamValue } from './flyout_v2_url_param';
import { decodeFlyoutV2UrlParam } from './flyout_v2_url_param';
import { markFlyoutV2UrlWrite } from './flyout_v2_url_write_guard';
import { docViewerFlyoutChain, writeDocViewerFlyoutChain } from './flyout_v2_doc_viewer_chain';

// ---------------------------------------------------------------------------
// Generation tracking (cascade-close guard)
// ---------------------------------------------------------------------------

/**
 * Monotonic counter bumped by every `writeOnOpen` call. Module-scoped (not a useRef) so that
 * `buildOnClose` can compare at call time vs. at invocation time — detecting whether any newer
 * open superseded the current one after `buildOnClose` was created.
 *
 * Keyed by `urlParamKey` to isolate the page-flyout context (flyoutV2) from the Timeline-flyout
 * context (flyoutV2Timeline). A new open in context A does NOT invalidate a pending close in
 * context B.
 *
 * This is the "cascade-close" guard: EUI fires `onClose` on a genuine close AND on a
 * cascade-eviction (a deeper flyout evicting the current slot occupant). Naive pop-on-close
 * corrupts the stack; the generation check lets the returned `onClose` ignore evictions.
 */
const writeGenerations: Record<string, number> = {};

/**
 * Stack of write-generations currently believed to be "open" for a given `urlParamKey`, mirroring
 * the shape of the URL array: index 0 is the root (session:'start', or a child of a flyout the
 * chain does not store), index 1 is the child (session:'inherit'). Capped at 2 entries, same as the
 * URL itself.
 *
 * The generation guard alone is not sufficient: when a root flyout with an open child is closed
 * as a whole (e.g. the tools flyout AND its child both dismissed together), EUI fires the CHILD's
 * onClose first (cascade), then the ROOT's own onClose second — but the root's write generation
 * is older than the child's, so the plain "am I the most recent write" check would wrongly treat
 * the root's onClose as a stale eviction and swallow it, leaving the child's `[root]` revert-write
 * as the final (wrong) URL state instead of the root's own `null` (fully cleared) write.
 *
 * This stack lets `buildOnClose` ask the more precise question: "is anything with a newer
 * generation than mine STILL open?" A 'start' write resets the stack to `[gen]` (discarding stale
 * entries, mirroring how it discards the stale URL chain too), which also self-heals any entry
 * that never got popped (e.g. a flyout unmounted through a path that skipped `onClose`).
 */
const openGenerationStacks: Record<string, number[]> = {};

/**
 * Generation of the open session:'start' root, per `urlParamKey`. Only its close ends the session:
 * a chain root opened as a child of an unstored flyout (e.g. Discover's doc viewer) is replaced in
 * that flyout's child slot by the next child, which keeps the session going.
 */
const sessionRootGenerations: Record<string, number | undefined> = {};

/**
 * Child generations closed together with their root, per `urlParamKey`. When a session ends (Back,
 * or closing the root), core closes the child flyout in its own React root without calling its
 * `onClose`, so the root's close accounts for the child. A child `onClose` that still arrives
 * afterwards is then ignored instead of writing its `[root]` fallback back.
 */
const closedWithRootGenerations: Record<string, Set<number>> = {};

/**
 * A session the next session:'start' open stacked on top of, in the same EUI history group.
 */
interface BackgroundedSession {
  /** The chain the URL held for it when it was backgrounded. */
  stack: FlyoutV2UrlParamValue;
  /** Its `openGenerationStacks` entry at that time. */
  openGenerations: number[];
  /** Its `sessionRootGenerations` entry at that time. */
  sessionRootGeneration: number | undefined;
}

/**
 * Sessions backgrounded by a newer session:'start' open, per `urlParamKey`, oldest first.
 *
 * EUI keeps them in the history group and its Back button brings the previous one back. Back
 * closes the current session root, whose own close fallback is `null`, so the writer writes the
 * previous session's chain back instead (see `buildOnClose`).
 */
const backgroundedSessions: Record<string, BackgroundedSession[]> = {};

/**
 * Whether EUI's flyout manager still holds a session of `historyKey`'s history group.
 *
 * EUI's close button and Escape remove the whole history group from the manager BEFORE they call
 * the flyout's `onClose`, while Back only removes the current session and leaves the previous one
 * (now in the foreground). Core does not forward EUI's close reason to `onClose`, so this is how
 * a session root's close tells Back apart from a real close.
 */
const isHistoryGroupOpen = (historyKey: symbol): boolean => {
  try {
    return getFlyoutManagerStore()
      .getState()
      .sessions.some((session) => session.historyKey === historyKey);
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface FlyoutUrlWriter {
  /**
   * Call when a flyout opens. Records the descriptor in the URL param.
   *
   * `mode = 'start'` (default): replaces the URL array with `[descriptor]`.
   *   Use for session:'start' opens — any existing chain is cleared.
   * `mode = 'inherit'`: appends `descriptor` to the current URL array (capped at 2).
   *   Use for session:'inherit' / `...AsChild` opens so the restore array contains
   *   both the parent (index 0) and the child (index 1). Without a stored session:'start' root
   *   (the parent is not stored, e.g. Discover's doc viewer), the array becomes `[descriptor]`
   *   marked `asChild`.
   */
  writeOnOpen: (descriptor: FlyoutDescriptor, mode?: 'start' | 'inherit') => void;
  /**
   * Call right after `writeOnOpen` to build the `onClose` callback for `openSystemFlyout`.
   *
   * The returned callback writes `[fallback]` (or clears the param if `fallback` is `null`)
   * unless something with a newer generation is still open — that would mean this close is a
   * cascade-eviction side effect, and writing would clobber the newer descriptor. When the newer
   * open has ALSO since closed (e.g. a root closing together with its already-cascaded child),
   * the write goes through even though this generation is no longer the most recent one.
   */
  buildOnClose: (fallback: FlyoutDescriptor | null) => () => void;
  /**
   * The session:'start' root (index 0) descriptor of the current chain, or `null` (also when the
   * root is the child of an unstored flyout). Reads the same storage the writer writes to, so
   * callers computing a child's close fallback never read the URL directly.
   */
  readRootDescriptor: () => FlyoutDescriptor | null;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Shared write-side helper for keeping the `flyoutV2` (or `flyoutV2Timeline`) URL param in sync
 * with whichever flyout chain is currently open.
 *
 * Parameterized by `(urlParamKey, historyKey)` so the page-flyout context and the
 * Timeline-flyout context are two independent instantiations of the same mechanism.
 *
 * Creates `createKbnUrlStateStorage` (following the legacy expandable-flyout pattern) and
 * exposes it for use by the restore hook (T-003). Writes use `history.replace` (never `push`)
 * to avoid creating extra Back/Forward stops.
 *
 * Flyouts of the doc viewer history group (Discover) never touch the URL: their chain is kept in
 * `docViewerFlyoutChain`, which Discover persists through the doc view's state.
 *
 * Degrades to a no-op when `history` lacks `location`/`replace` (many unit tests pass a
 * minimal history object), except for the doc viewer history group.
 */
export const useFlyoutV2UrlWriter = (urlParamKey: string, historyKey: symbol): FlyoutUrlWriter => {
  const history = useHistory();
  const hasUsableHistory = !!history?.location && typeof history.replace === 'function';
  const isDocViewerChain = historyKey === DOC_VIEWER_FLYOUT_HISTORY_KEY;

  // createKbnUrlStateStorage is the Kibana-standard URL state layer used by the legacy
  // expandable-flyout package. We create it here (a) for consistency with that pattern,
  // (b) so the restore hook (T-003) can share the same storage instance when reading back
  // on mount via `change$` / `get`. Write-side uses direct history.replace (synchronous)
  // so tests can assert the URL immediately without waiting on microtask batching.
  const urlStorage = useMemo(() => {
    if (!hasUsableHistory) return null;
    try {
      return createKbnUrlStateStorage({ useHash: false, useHashQuery: false, history });
    } catch {
      return null;
    }
  }, [hasUsableHistory, history]);

  // Reads the current URL stack, preferring the pending (unflushed) value in urlStorage
  // so 'inherit' appends are consistent even when urlStorage has buffered an update.
  const readCurrentStack = useCallback((): FlyoutV2UrlParamValue => {
    if (isDocViewerChain) return docViewerFlyoutChain.stack;
    if (!hasUsableHistory) return [];
    const pending = urlStorage?.get<FlyoutV2UrlParamValue>(urlParamKey);
    if (pending) return pending;
    const raw = new URLSearchParams(history.location.search).get(urlParamKey);
    return decodeFlyoutV2UrlParam(raw) ?? [];
  }, [isDocViewerChain, hasUsableHistory, urlStorage, urlParamKey, history]);

  // Writes directly via history.replace so the URL update is synchronous.
  // Using history.replace (not push) means no extra Back/Forward stops are created.
  // Mark before replace so useFlyoutV2RestoreFromUrl's history listener ignores self-writes.
  const writeToUrl = useCallback(
    (stack: FlyoutV2UrlParamValue | null, isOpen: boolean) => {
      if (isDocViewerChain) {
        writeDocViewerFlyoutChain(stack, isOpen);
        return;
      }
      if (!hasUsableHistory) return;
      const params = new URLSearchParams(history.location.search);
      if (stack && stack.length > 0) {
        params.set(urlParamKey, encode(stack));
      } else {
        params.delete(urlParamKey);
      }
      const serialized = params.toString();
      markFlyoutV2UrlWrite(urlParamKey);
      history.replace({ ...history.location, search: serialized ? `?${serialized}` : '' });
    },
    [isDocViewerChain, hasUsableHistory, history, urlParamKey]
  );

  const canWrite = hasUsableHistory || isDocViewerChain;

  // The chain's session:'start' root; a root marked `asChild` is itself the child of an unstored
  // flyout, so it is not the parent of the next child.
  const readSessionRoot = useCallback((): FlyoutDescriptor | null => {
    const [root] = readCurrentStack();
    return root && !root.asChild ? root : null;
  }, [readCurrentStack]);

  const writeOnOpen = useCallback(
    (descriptor: FlyoutDescriptor, mode: 'start' | 'inherit' = 'start') => {
      if (!canWrite) return;
      const generation = (writeGenerations[urlParamKey] ?? 0) + 1;
      writeGenerations[urlParamKey] = generation;

      if (mode === 'start') {
        // A 'start' open stacks on the open session of its history group, if any: remember that
        // session's chain so Back can write it back. Otherwise nothing is left to go back to.
        const currentStack = readCurrentStack();
        const sessions = backgroundedSessions[urlParamKey] ?? [];
        backgroundedSessions[urlParamKey] = sessions;
        if (isHistoryGroupOpen(historyKey) && currentStack.length > 0) {
          sessions.push({
            stack: currentStack,
            openGenerations: [...(openGenerationStacks[urlParamKey] ?? [])],
            sessionRootGeneration: sessionRootGenerations[urlParamKey],
          });
        } else {
          sessions.length = 0;
        }
        // A 'start' open is a new top-level flyout; discard any existing chain.
        writeToUrl([descriptor], true);
        openGenerationStacks[urlParamKey] = [generation];
        sessionRootGenerations[urlParamKey] = generation;
        closedWithRootGenerations[urlParamKey]?.clear();
        return;
      }

      // A child open keeps the session-start root (index 0) and sets the child slot to the new
      // descriptor — REPLACING any existing child. A child opened from within another child
      // (e.g. tool -> document -> host) must persist as [root, currentDeepestChild]; appending and
      // slicing to 2 would instead keep the stale first two entries and drop the newest child (the
      // one the user is actually looking at).
      const root = readSessionRoot();
      if (root) {
        writeToUrl([root, descriptor], true);
        // Keep the root's generation (index 0), replace the child's (index 1) — mirrors the URL.
        const [rootGeneration] = openGenerationStacks[urlParamKey] ?? [];
        openGenerationStacks[urlParamKey] = [rootGeneration ?? generation, generation];
        return;
      }

      // The parent is not stored (e.g. Discover's doc viewer), so the child is the whole chain and
      // replaces any previous child, the same way the parent's child slot does.
      writeToUrl([{ ...descriptor, asChild: true }], true);
      openGenerationStacks[urlParamKey] = [generation];
      sessionRootGenerations[urlParamKey] = undefined;
    },
    [canWrite, urlParamKey, historyKey, readCurrentStack, readSessionRoot, writeToUrl]
  );

  const buildOnClose = useCallback(
    (fallback: FlyoutDescriptor | null): (() => void) => {
      if (!canWrite) return () => {};
      const ownGeneration = writeGenerations[urlParamKey] ?? 0;
      return () => {
        const closedWithRoot = closedWithRootGenerations[urlParamKey] ?? new Set<number>();
        closedWithRootGenerations[urlParamKey] = closedWithRoot;
        if (closedWithRoot.delete(ownGeneration)) return;

        // A backgrounded session closing on its own (e.g. the cascade of a real close of the
        // group) is not on screen, so it leaves the URL alone and just stops being restorable.
        const sessions = backgroundedSessions[urlParamKey] ?? [];
        const backgroundedIndex = sessions.findIndex(
          ({ openGenerations }) => openGenerations[0] === ownGeneration
        );
        if (backgroundedIndex !== -1) {
          sessions.splice(backgroundedIndex, 1);
          return;
        }

        const stack = openGenerationStacks[urlParamKey] ?? [];
        if (ownGeneration === sessionRootGenerations[urlParamKey]) {
          // The session root closing ends its whole session, so its child is closed too.
          stack
            .filter((openGeneration) => openGeneration !== ownGeneration)
            .forEach((childGeneration) => closedWithRoot.add(childGeneration));
          stack.length = 0;
          sessionRootGenerations[urlParamKey] = undefined;

          // Back brings the previous session of the history group back on screen: write its
          // chain back. A real close removes the whole group, so nothing is left to restore.
          const previous = isHistoryGroupOpen(historyKey) ? sessions.pop() : undefined;
          if (!previous) {
            sessions.length = 0;
          } else {
            openGenerationStacks[urlParamKey] = [...previous.openGenerations];
            sessionRootGenerations[urlParamKey] = previous.sessionRootGeneration;
            writeToUrl(previous.stack, true);
            return;
          }
        } else {
          const ownIndex = stack.indexOf(ownGeneration);
          if (ownIndex !== -1) {
            stack.splice(ownIndex, 1);
          }
        }

        // If something with a newer generation is STILL open, this close is a cascade-eviction
        // side effect — do NOT overwrite the newer descriptor with this, now-stale, fallback.
        const hasNewerStillOpen = stack.some((openGeneration) => openGeneration > ownGeneration);
        if (hasNewerStillOpen) return;

        writeToUrl(fallback ? [fallback] : null, false);
      };
    },
    [canWrite, urlParamKey, historyKey, writeToUrl]
  );

  const readRootDescriptor = useCallback(
    (): FlyoutDescriptor | null => (canWrite ? readSessionRoot() : null),
    [canWrite, readSessionRoot]
  );

  return useMemo(
    () => ({ writeOnOpen, buildOnClose, readRootDescriptor }),
    [writeOnOpen, buildOnClose, readRootDescriptor]
  );
};
