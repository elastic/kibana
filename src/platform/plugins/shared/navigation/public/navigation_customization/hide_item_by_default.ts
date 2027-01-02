/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import type { NavigationCustomization } from '@kbn/core-chrome-browser';
import { replayMoves } from '@kbn/core-chrome-navigation-customization';
import { NAV_AUTO_HIDDEN_STORAGE_KEY, NAV_CUSTOMIZATION_STORAGE_KEY } from '../../common/constants';
import type { AutoHiddenItems, HideItemByDefaultResult } from './navigation_customization_service';

const EMPTY_CUSTOMIZATION: NavigationCustomization = { moves: [], hidden: [] };

/**
 * Reads a key from the server rather than the page's preloaded copy, which misses what other tabs
 * saved since this page loaded. User storage has no conditional write, so this narrows the window
 * to this call instead of the page's lifetime.
 */
const readFresh = async <T>(http: CoreStart['http'], key: string, defaultValue: T): Promise<T> => {
  const { value } = await http.get<{ value: T | null | undefined }>(
    `/internal/user_storage/${encodeURIComponent(key)}`
  );
  return value ?? defaultValue;
};

/** Length of the longest increasing subsequence (patience sorting). */
const longestIncreasingLength = (values: readonly number[]): number => {
  const tails: number[] = [];
  for (const value of values) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (tails[mid] < value) low = mid + 1;
      else high = mid;
    }
    tails[low] = value;
  }
  return tails.length;
};

/**
 * Whether the user already placed the item themselves: hid it, or saved an order in which it may
 * have been moved. As `computeMoves` does, the longest run of items still in default order counts
 * as unmoved: the item counts as moved unless every such run includes it, that is unless leaving
 * it out shortens the run. The stored moves can't say this: moving an item one slot down can be
 * saved as its neighbour moving up. So moving another item past it (Discover to the top) doesn't
 * count, while a swap with a neighbour, which reads either way, counts as the user's.
 */
const isPlacedByUser = (
  { moves, hidden }: NavigationCustomization,
  id: string,
  defaultItemIds: readonly string[]
): boolean => {
  if (hidden.some((hiddenId) => hiddenId === id)) return true;
  const order = replayMoves(defaultItemIds, moves, (itemId) => itemId);
  const defaultPositions = order.map((itemId) => defaultItemIds.indexOf(itemId));
  const withoutItem = defaultPositions.filter((_, index) => order[index] !== id);
  return longestIncreasingLength(withoutItem) === longestIncreasingLength(defaultPositions);
};

/**
 * The hide itself, loaded on first use so it stays out of the page-load bundle. `defaultItemIds`
 * is the active nav's default order; an id that isn't in it is left alone, as is an item the user
 * already placed.
 */
export const runHideItemByDefault = async ({
  id,
  http,
  userStorage,
  defaultItemIds,
}: {
  id: string;
  http: CoreStart['http'];
  userStorage: CoreStart['userStorage'];
  defaultItemIds: readonly string[];
}): Promise<HideItemByDefaultResult> => {
  if (!defaultItemIds.includes(id)) return 'skipped';

  const autoHidden = await readFresh<AutoHiddenItems>(http, NAV_AUTO_HIDDEN_STORAGE_KEY, {});
  if (Object.hasOwn(autoHidden, id)) return 'skipped';

  const customization = await readFresh(http, NAV_CUSTOMIZATION_STORAGE_KEY, EMPTY_CUSTOMIZATION);
  const isCustomizedByUser = isPlacedByUser(customization, id, defaultItemIds);

  if (!isCustomizedByUser) {
    await userStorage.set<NavigationCustomization>(NAV_CUSTOMIZATION_STORAGE_KEY, {
      moves: customization.moves,
      // `hidden` is typed as deep link ids but holds node ids (`id ?? link`); the modal casts too.
      hidden: [...customization.hidden, id] as NavigationCustomization['hidden'],
    });
  }

  const result: HideItemByDefaultResult = isCustomizedByUser ? 'skipped' : 'hidden';
  // Marked last: if the write above fails, the next call tries again. If this write fails, the
  // next call finds the item already hidden and records it as skipped.
  await userStorage.set<AutoHiddenItems>(NAV_AUTO_HIDDEN_STORAGE_KEY, {
    ...autoHidden,
    [id]: result,
  });

  return result;
};
