/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { copyToClipboard, getFlyoutManagerStore, type EuiFlyoutMenuAction } from '@elastic/eui';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import React, {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../../hooks/use_kibana';
import { formatRef, objectPath, type ObjectRef, type SourceDraft } from './object_navigation';

/**
 * The object flyouts of a page, as EUI's flyout system stacks them (the way Discover stacks a
 * service flyout on a document's): the first object opened from a list is the main flyout, a
 * session that starts a history group; every object or suggestion opened from inside a flyout is a
 * child flyout in that same group (`session="start"` with the same `historyKey`), so EUI draws its
 * own Back button and history menu. This module only keeps the list of what is open and the URL in
 * step with it; there is no back link of our own.
 */

/** What one flyout of the stack shows: an object, or one suggestion about an object. */
export type StackEntry =
  | { type: 'object'; ref: ObjectRef }
  | { type: 'suggestion'; ref: ObjectRef; key: string }
  /** A suggested detection source for `ref`, to review and create. It has no URL of its own. */
  | { type: 'source'; ref: ObjectRef; draft: SourceDraft };

export const objectEntry = (ref: ObjectRef): StackEntry => ({ type: 'object', ref });

/** Identifies an entry: what the URL names, and what tells one flyout from another. */
export const entryKey = (entry: StackEntry): string =>
  entry.type === 'object'
    ? formatRef(entry.ref)
    : entry.type === 'source'
      ? `${formatRef(entry.ref)}|source|draft`
      : `${formatRef(entry.ref)}|suggestion|${entry.key}`;

interface StackState {
  entries: StackEntry[];
  /** Shared by every flyout of the stack, so EUI groups them under one Back button. */
  historyKey: symbol;
  /** Tells this stack's flyouts from an earlier one's (their ids and React keys). */
  group: number;
}

let groups = 0;
const freshState = (entries: StackEntry[]): StackState => {
  groups += 1;
  return { entries, historyKey: Symbol('nightshiftObjectFlyouts'), group: groups };
};

export const flyoutIdFor = (group: number, index: number) =>
  `nightshiftObjectFlyout-${group}-${index}`;

/** Whether EUI still has a session of the group: Back leaves it, closing the flyout ends it. */
const isGroupOpen = (historyKey: symbol): boolean => {
  try {
    return getFlyoutManagerStore()
      .getState()
      .sessions.some((session) => session.historyKey === historyKey);
  } catch {
    return false;
  }
};

export interface ObjectFlyoutStackApi {
  entries: StackEntry[];
  historyKey: symbol;
  group: number;
  /** A child flyout on the stack, or the main flyout when none is open. */
  push: (entry: StackEntry) => void;
  /** Starts again: this entry is the main flyout of a new stack. */
  openMain: (entry: StackEntry) => void;
  /** Swaps the top entry for another of the same kind of flyout (no new Back step). */
  replaceTop: (entry: StackEntry) => void;
  /** The same as EUI's Back: closes the top child flyout. */
  back: () => void;
  /** Closes the whole stack. */
  closeAll: () => void;
  /** What a flyout's `onClose` calls with its position: Back, or the end of the stack. */
  handleClose: (index: number) => void;
}

export interface UseObjectFlyoutStackOptions {
  /**
   * The chain of objects the URL names, bottom to top (an old link names the object it was
   * reached from first), or undefined when it names none. Leave out for a host with no URL.
   */
  urlEntries?: StackEntry[];
  /** Puts the new top-most entry in the URL (undefined: nothing is open). */
  writeUrl?: (top: StackEntry | undefined, mode: 'push' | 'replace') => void;
}

/**
 * The stack of open flyouts, and the URL for its top-most one. The URL leads when it changes from
 * outside (a list row, the browser's Back, a pasted link): an entry already in the stack drops the
 * ones above it, anything else starts a new stack. What the stack itself does (a child flyout,
 * Back, close) writes the URL, and is not read back.
 */
export const useObjectFlyoutStack = ({
  urlEntries,
  writeUrl,
}: UseObjectFlyoutStackOptions = {}): ObjectFlyoutStackApi => {
  const urlTop =
    urlEntries && urlEntries.length > 0 ? urlEntries[urlEntries.length - 1] : undefined;
  const urlKey = urlTop ? entryKey(urlTop) : undefined;
  const [state, setState] = useState<StackState>(() => freshState(urlEntries ?? []));
  const stateRef = useRef(state);
  const seen = useRef(urlKey);
  const urlEntriesRef = useRef(urlEntries);
  urlEntriesRef.current = urlEntries;
  const writeRef = useRef(writeUrl);
  writeRef.current = writeUrl;

  const commit = useCallback((next: StackState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  // Before paint, so a list row's flyout is there in the same frame as its URL.
  useLayoutEffect(() => {
    if (urlKey === seen.current) {
      return;
    }
    seen.current = urlKey;
    const previous = stateRef.current;
    const index = urlKey ? previous.entries.findIndex((entry) => entryKey(entry) === urlKey) : -1;
    if (index >= 0) {
      if (index < previous.entries.length - 1) {
        try {
          // The flyouts above leave EUI's history first, so removing them does not end the group.
          getFlyoutManagerStore().goToFlyout(flyoutIdFor(previous.group, index), 'main');
        } catch {
          // Nothing to reorder when EUI holds no such flyout.
        }
        commit({ ...previous, entries: previous.entries.slice(0, index + 1) });
      }
      return;
    }
    commit(freshState(urlEntriesRef.current ?? []));
  }, [urlKey, commit]);

  const closeAll = useCallback(() => {
    seen.current = undefined;
    commit(freshState([]));
    writeRef.current?.(undefined, 'push');
  }, [commit]);

  const openMain = useCallback(
    (entry: StackEntry) => {
      seen.current = entryKey(entry);
      commit(freshState([entry]));
      writeRef.current?.(entry, 'push');
    },
    [commit]
  );

  const push = useCallback(
    (entry: StackEntry) => {
      const previous = stateRef.current;
      const top = previous.entries[previous.entries.length - 1];
      if (!top) {
        openMain(entry);
        return;
      }
      if (entryKey(top) === entryKey(entry)) {
        return;
      }
      seen.current = entryKey(entry);
      commit({ ...previous, entries: [...previous.entries, entry] });
      writeRef.current?.(entry, 'push');
    },
    [commit, openMain]
  );

  const replaceTop = useCallback(
    (entry: StackEntry) => {
      const previous = stateRef.current;
      if (previous.entries.length === 0) {
        return;
      }
      seen.current = entryKey(entry);
      commit({ ...previous, entries: [...previous.entries.slice(0, -1), entry] });
      writeRef.current?.(entry, 'replace');
    },
    [commit]
  );

  /** Keeps the first `count` entries, and puts the URL on the new top. Already done: nothing. */
  const popTo = useCallback(
    (count: number) => {
      const previous = stateRef.current;
      if (count >= previous.entries.length) {
        return;
      }
      if (count <= 0) {
        closeAll();
        return;
      }
      const entries = previous.entries.slice(0, count);
      const top = entries[entries.length - 1];
      seen.current = entryKey(top);
      commit({ ...previous, entries });
      writeRef.current?.(top, 'replace');
    },
    [commit, closeAll]
  );

  const back = useCallback(() => {
    const previous = stateRef.current;
    if (previous.entries.length < 2) {
      closeAll();
      return;
    }
    try {
      getFlyoutManagerStore().goBack();
    } catch {
      // Without EUI's manager only our own list changes.
    }
    popTo(previous.entries.length - 1);
  }, [closeAll, popTo]);

  const handleClose = useCallback(
    (index: number) => {
      const previous = stateRef.current;
      if (index >= previous.entries.length) {
        // Already handled: the flyout was removed by something that updated the list first.
        return;
      }
      // EUI calls `onClose` after it has removed the flyout. If the group is gone, it was closed
      // (the close button, Escape): close everything. If it remains, it was Back, or a jump back
      // in the history menu: the flyouts from this one up are gone.
      if (index === 0 || !isGroupOpen(previous.historyKey)) {
        closeAll();
      } else {
        popTo(index);
      }
    },
    [closeAll, popTo]
  );

  return useMemo(
    () => ({
      entries: state.entries,
      historyKey: state.historyKey,
      group: state.group,
      push,
      openMain,
      replaceTop,
      back,
      closeAll,
      handleClose,
    }),
    [state, push, openMain, replaceTop, back, closeAll, handleClose]
  );
};

export interface StackEntryContext {
  /** The flyout's own `onClose`, for the template inside it. */
  onClose: () => void;
  /** A child flyout: opened from another, so EUI shows Back. */
  isChild: boolean;
}

/** The test subject of the flyout of an entry. */
export const entryTestSubject = (entry: StackEntry): string =>
  entry.type === 'suggestion'
    ? 'nightshiftSuggestionFlyout'
    : entry.type === 'source'
      ? 'nightshiftSourceDraftFlyout'
      : entry.ref.kind === 'team'
        ? 'nightshiftTeamFlyout'
        : entry.ref.kind === 'service'
          ? 'nightshiftServiceFlyout'
          : 'nightshiftKnowledgeReader';

/**
 * Where a flyout's content puts its icon buttons in EUI's menu bar, beside the close button (as
 * Discover puts its link icon). The frame owns the menu, so the content hands them up; absent
 * outside a stack.
 */
export const FlyoutMenuActionsContext = createContext<
  ((actions: EuiFlyoutMenuAction[]) => void) | undefined
>(undefined);

const COPY_LINK = i18n.translate('xpack.nightshift.objectFlyout.copyLink', {
  defaultMessage: 'Copy link',
});
const LINK_COPIED = i18n.translate('xpack.nightshift.objectFlyout.linkCopied', {
  defaultMessage: 'Link copied',
});

/**
 * "Copy link", always last before the close button. It is there from the first render, so the
 * menu bar does not appear (and push the header down) once the content loads.
 */
/** Where an entry lives on its own page (a suggestion is a part of its object's flyout). */
export const pathOf = (entry: StackEntry): string => objectPath(entry.ref);

const useCopyLinkAction = (entry: StackEntry): EuiFlyoutMenuAction => {
  const { application } = useKibana().services;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    iconType: copied ? 'check' : 'link',
    'aria-label': COPY_LINK,
    toolTipContent: copied ? LINK_COPIED : COPY_LINK,
    // The entry's own page, which opens this flyout, whatever page the flyout is on now.
    onClick: () =>
      setCopied(
        copyToClipboard(
          application
            ? `${window.location.origin}${application.getUrlForApp(NIGHTSHIFT_APP_ID, {
                path: pathOf(entry),
              })}`
            : window.location.href
        )
      ),
    'data-test-subj': 'nightshiftObjectFlyoutCopyLink',
  };
};

/** A child flyout is at least this wide, so a table of services reads the same in either. */
export const CHILD_MIN_WIDTH = 660;

const StackedFlyout = ({
  stack,
  entry,
  index,
  titleOf,
  renderEntry,
  overlay,
  inheritSession,
}: {
  stack: ObjectFlyoutStackApi;
  entry: StackEntry;
  index: number;
  /** Float over the page with a mask instead of pushing its content aside. */
  overlay?: boolean;
  /**
   * Open beside an already-active flyout session (e.g. the investigation): the first frame inherits
   * instead of starting a history group that replaces the parent.
   */
  inheritSession?: boolean;
  titleOf: (entry: StackEntry) => string;
  renderEntry: (entry: StackEntry, context: StackEntryContext) => ReactNode;
}) => {
  const { handleClose } = stack;
  const isChild = index > 0;
  // Beside an investigation (or similar): every stack frame inherits so children open to the left
  // of the parent, not as a new history group to the right. Standalone stacks still use start.
  const inheritsParent = Boolean(inheritSession);
  // EUI re-registers a flyout, and so closes its history group, when its menu title changes: it
  // is whatever the entry was called when it opened, however its name loads afterwards.
  const [menuTitle] = useState(() => titleOf(entry));
  const onClose = useCallback(() => handleClose(index), [handleClose, index]);
  const [contentActions, setContentActions] = useState<EuiFlyoutMenuAction[]>([]);
  const copyLink = useCopyLinkAction(entry);
  // Only the menu title and the size make EUI re-register the flyout; its actions can change.
  // A source draft is not saved anywhere, so there is no link to it.
  const trailingActions = useMemo(
    () => (entry.type === 'source' ? contentActions : [...contentActions, copyLink]),
    [contentActions, copyLink, entry.type]
  );
  return (
    <FlyoutTemplate.Frame
      id={flyoutIdFor(stack.group, index)}
      onClose={onClose}
      {...(inheritsParent
        ? { session: 'inherit' as const, size: 'm' as const, minWidth: CHILD_MIN_WIDTH }
        : {
            session: 'start' as const,
            historyKey: stack.historyKey,
            size: 'm' as const,
            ...(isChild
              ? // Not resizable: a pixel width would be re-clamped under a nested session.
                { minWidth: CHILD_MIN_WIDTH }
              : overlay
                ? { type: 'overlay' as const, resizable: true }
                : { type: 'push' as const, pushMinBreakpoint: 'xl' as const, resizable: true }),
          })}
      ownFocus={Boolean(overlay) && !inheritsParent}
      flyoutMenuProps={{ title: menuTitle, trailingActions }}
      closeButtonProps={
        entry.type === 'object' && entry.ref.kind === 'entry'
          ? { 'data-test-subj': 'nightshiftKnowledgeReaderClose' }
          : undefined
      }
      data-test-subj={entryTestSubject(entry)}
    >
      <FlyoutMenuActionsContext.Provider value={setContentActions}>
        {renderEntry(entry, { onClose, isChild: isChild || inheritsParent })}
      </FlyoutMenuActionsContext.Provider>
    </FlyoutTemplate.Frame>
  );
};

/**
 * One EUI flyout per entry of the stack: the main flyout, then a child flyout for each object or
 * suggestion opened from inside. `renderEntry` returns the entry's `FlyoutTemplate`; the frame
 * here owns the flyout, so the template inside can load, and change, without closing the group.
 */
export const ObjectFlyoutStack = ({
  stack,
  titleOf,
  renderEntry,
  overlay,
  inheritSession,
}: {
  stack: ObjectFlyoutStackApi;
  /** Float over the page (a flyout opened from a page that has none of its own). */
  overlay?: boolean;
  /** First frame inherits the active session (side child) instead of replacing it. */
  inheritSession?: boolean;
  /** What EUI's history calls the entry; read once when its flyout opens. */
  titleOf: (entry: StackEntry) => string;
  renderEntry: (entry: StackEntry, context: StackEntryContext) => ReactNode;
}) => (
  <>
    {stack.entries.map((entry, index) => (
      <StackedFlyout
        key={`${stack.group}-${index}`}
        stack={stack}
        entry={entry}
        index={index}
        titleOf={titleOf}
        renderEntry={renderEntry}
        overlay={overlay}
        inheritSession={inheritSession}
      />
    ))}
  </>
);
