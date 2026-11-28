/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Hotkey } from '@tanstack/hotkeys';
import type { HotkeyScope } from '@kbn/core-hotkeys-browser';

/**
 * Where a hotkey can be triggered from: `'any'` for a hotkey that is not tied to an app, or the id
 * of the app it belongs to. A `global` hotkey is not tied to an app, and neither is a `context` hotkey
 * that does not say which app it is for.
 */
export type HotkeyArea = 'any' | { appId: string };

export const getHotkeyArea = ({
  scope,
  appId,
}: {
  scope: HotkeyScope;
  appId?: string;
}): HotkeyArea => (appId && scope !== 'global' ? { appId } : 'any');

/** Whether there can be a moment when both hotkeys are active, that is, whether they may compete. */
export const areasOverlap = (a: HotkeyArea, b: HotkeyArea): boolean =>
  a === 'any' || b === 'any' || a.appId === b.appId;

const toSteps = (keys: Hotkey): ReadonlyArray<string> => (typeof keys === 'string' ? [keys] : keys);

/**
 * Whether pressing one of the hotkeys would also start or complete the other: they are the same, or
 * one is the start of the other, as `G` is of the sequence `G D`. Expects normalized keys.
 */
export const keysConflict = (a: Hotkey, b: Hotkey): boolean => {
  const first = toSteps(a);
  const second = toSteps(b);
  const shared = Math.min(first.length, second.length);
  return shared > 0 && first.slice(0, shared).every((step, index) => step === second[index]);
};
