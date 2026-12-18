/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useHotkey } from '../../hooks/use_hotkey';

/**
 * These components draw nothing. Mounting one registers its hotkeys and unmounting it removes them,
 * which is what ties a `context` hotkey to the component that owns it.
 */

/** Registered while the notes flyout is open. */
export const NotesHotkeys = ({ onClose }: { onClose: () => void }) => {
  useHotkey({
    id: 'hotkeysExamples:closeNotes',
    keys: 'Escape',
    label: 'Close the notes flyout',
    description: 'A context hotkey: it exists only while the notes flyout is open',
    scope: 'context',
    group: 'Scopes',
    handler: onClose,
  });
  return null;
};

/**
 * Registered with the flyout's list. `target` is the list's element, so the keys only fire while
 * focus is inside it. A `target` of `null` registers nothing, which is what happens until the list
 * has mounted. `undefined` means the whole page.
 */
export const ListHotkeys = ({
  target,
  onMove,
}: {
  target: HTMLElement | null | undefined;
  onMove: (key: 'J' | 'K', delta: 1 | -1) => void;
}) => {
  useHotkey({
    id: 'hotkeysExamples:selectNext',
    keys: 'J',
    label: 'Select the next item',
    group: 'Scopes',
    target,
    handler: () => onMove('J', 1),
  });

  useHotkey({
    id: 'hotkeysExamples:selectPrevious',
    keys: 'K',
    label: 'Select the previous item',
    group: 'Scopes',
    target,
    handler: () => onMove('K', -1),
  });

  return null;
};
