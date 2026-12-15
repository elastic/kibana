/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Per-bucket Color-by / Stat selection, persisted to `localStorage`.
 *
 * The Grouped grid view lets the user pick a metric (`Color by`) and an
 * aggregation (`Stat`) per bucket — one bucket being a single category
 * card (`hosts`, `services`, …) or, for Kubernetes, a single sub-type
 * row (`kubernetes:pods`, `kubernetes:nodes`, …).
 *
 * We persist the choices per-bucket so the user's setup survives
 * navigation between `/entities` and the per-category pages
 * (`/entities/hosts`, `/entities/kubernetes`). Same pattern as the
 * `useEntitiesViewMode` hook in `all_entities_view.tsx`: hydrate from
 * storage on first render, write back on every change, no cross-tab
 * sync (the user is always in one tab when they click around).
 */

import { useCallback, useEffect, useState } from 'react';
import {
  STAT_OPTIONS,
  findMetric,
  getDefaultMetricId,
  type BucketKey,
  type StatId,
} from './bucket_metrics';
import { defaultColoring, normalizeColoring, type ColoringConfig } from './palette_coloring';
import { useVariation } from './variation_context';

// Bumped to v4 to drop persisted Custom/Steps colouring that was seeded
// by picker mount (wrong thresholds / a Gradient ramp). v3 had already
// reset Color-by to Health; this pass also resets per-bucket palette
// config so unedited Steps can match Automatic again. Older keys are
// left behind so rolling back a lab build keeps prior setups.
const STORAGE_KEY = 'entityCentricLab.bucketMetricSelection.v4';
const DEFAULT_STAT: StatId = 'last';

export interface BucketSelection {
  readonly metricId: string;
  readonly statId: StatId;
  /**
   * Optional value-ramp coloring config (ElasticOn only). Defaults to
   * the active Color palette variant so older persisted selections
   * without this field keep their previous behavior.
   */
  readonly coloring: ColoringConfig;
}

interface StoredSelectionMap {
  readonly [bucketKey: string]: BucketSelection | undefined;
}

const isStatId = (value: unknown): value is StatId =>
  typeof value === 'string' && STAT_OPTIONS.some((option) => option.id === value);

const isStoredSelection = (value: unknown): value is BucketSelection =>
  Boolean(
    value &&
    typeof value === 'object' &&
    typeof (value as BucketSelection).metricId === 'string' &&
    isStatId((value as BucketSelection).statId)
  );

const readStorage = (): StoredSelectionMap => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as StoredSelectionMap;
  } catch {
    return {};
  }
};

const writeStorage = (map: StoredSelectionMap): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Quota / blocked — keep the in-memory value so the current session
    // still works; the preference just won't persist.
  }
};

/**
 * Hydrate the selection for a bucket. Validates the persisted metricId
 * against the *current* catalog so a stale id (catalog renamed since
 * the user last visited) silently falls back to the bucket's default
 * instead of leaving the dropdown showing an unknown value.
 */
/** Factory defaults for a bucket (ignores localStorage). */
export const getDefaultBucketSelection = (bucketKey: BucketKey): BucketSelection => ({
  metricId: getDefaultMetricId(bucketKey),
  statId: DEFAULT_STAT,
  coloring: defaultColoring(),
});

const hydrate = (bucketKey: BucketKey): BucketSelection => {
  const stored = readStorage()[bucketKey];
  if (!isStoredSelection(stored)) {
    return getDefaultBucketSelection(bucketKey);
  }
  const metric = findMetric(bucketKey, stored.metricId);
  return {
    metricId: metric ? stored.metricId : getDefaultMetricId(bucketKey),
    statId: stored.statId,
    // `coloring` is newer than v3 storage — coerce whatever's there (or
    // nothing) into a valid config so pre-palette selections stay on
    // severity tones.
    coloring: normalizeColoring((stored as Partial<BucketSelection>).coloring),
  };
};

export const useBucketMetricSelection = (
  bucketKey: BucketKey
): {
  readonly selection: BucketSelection;
  readonly setMetricId: (metricId: string) => void;
  readonly setStatId: (statId: StatId) => void;
  readonly setSelection: (next: BucketSelection) => void;
} => {
  const colorPalette = useVariation('colorPalette');
  const [selection, setSelectionState] = useState<BucketSelection>(() => hydrate(bucketKey));

  // Automatic tiles read the variant at render time. Custom palette id is
  // stored, so re-normalize in memory when the variant flips. Don't persist:
  // the variant, not a saved Display options choice, owns that default.
  useEffect(() => {
    setSelectionState((current) => {
      const coloring = normalizeColoring(current.coloring);
      if (coloring.paletteId === current.coloring.paletteId) return current;
      return { ...current, coloring };
    });
  }, [colorPalette]);

  const persist = useCallback(
    (next: BucketSelection) => {
      setSelectionState(next);
      const current = readStorage();
      writeStorage({ ...current, [bucketKey]: next });
    },
    [bucketKey]
  );

  const setMetricId = useCallback(
    (metricId: string) => persist({ ...selection, metricId }),
    [persist, selection]
  );

  const setStatId = useCallback(
    (statId: StatId) => persist({ ...selection, statId }),
    [persist, selection]
  );

  // Commit both fields in one write. The per-field setters each close
  // over the same `selection` snapshot, so calling them back-to-back in
  // a single tick would clobber one another — the flyout's Apply button
  // uses this to persist a metric + stat change atomically.
  const setSelection = useCallback((next: BucketSelection) => persist(next), [persist]);

  return { selection, setMetricId, setStatId, setSelection };
};
