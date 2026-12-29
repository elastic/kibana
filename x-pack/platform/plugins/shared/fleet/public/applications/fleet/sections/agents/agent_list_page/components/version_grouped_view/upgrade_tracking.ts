/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrackedUpgradeState } from '../../hooks/use_tracked_upgrades';

export const minorUpgradeKey = (minorKey: string) => `minor:${minorKey}`;
export const patchUpgradeKey = (minorKey: string, patchKey: string) =>
  `patch:${minorKey}/${patchKey}`;

/** The upgrades started from the view, as the version sections need them. */
export interface UpgradeTracking {
  /** Tracked upgrades by group key. */
  byKey: Record<string, TrackedUpgradeState>;
  onDismiss: (groupKey: string) => void;
  onViewActivity?: () => void;
}

export const isUpgradeActive = (tracking: UpgradeTracking, groupKey: string) =>
  Boolean(tracking.byKey[groupKey]?.progress.isActive);
