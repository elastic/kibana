/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semverCoerce from 'semver/functions/coerce';
import semverCompare from 'semver/functions/compare';
import semverLt from 'semver/functions/lt';

import { AgentStatuses } from '../../../../../../../common/constants';
import type { AgentStatus } from '../../../../../../../common/types';
import type { AgentVersionSummaryItem } from '../../../../../../../common/types/rest_spec/agent';
import { AGENTS_PREFIX } from '../../../../constants';

/** Version the API reports for agents that report none. Mirrors the server constant. */
export const UNKNOWN_VERSION = '__unknown__';

const VERSION_FIELD = `${AGENTS_PREFIX}.local_metadata.elastic.agent.version`;

export interface PatchVersionGroup {
  /** Normalized version, for example `9.1.2`. Snapshot and build suffixes are merged into it. */
  key: string;
  label: string;
  total: number;
  statusSummary: Record<AgentStatus, number>;
  /** The versions as the agents report them, used to filter agents on this group. */
  rawVersions: string[];
  /** Agents in this group that run an older version than the latest available one. */
  behindTotal: number;
  isBehind: boolean;
  isLatest: boolean;
}

export interface MinorVersionGroup {
  /** For example `9.1`, or `unknown`. */
  key: string;
  /** For example `9.1.x`, or `Unknown version`. */
  label: string;
  total: number;
  statusSummary: Record<AgentStatus, number>;
  rawVersions: string[];
  /** Agents in this group that run an older version than the latest available one. */
  behindTotal: number;
  /** At least one patch version of the group is older than the latest available one. */
  isBehind: boolean;
  /** Every patch version of the group is at least the latest available one. */
  isLatest: boolean;
  isUnknown: boolean;
  /** Agents of the group that report no version at all. Only set for the unknown group. */
  includesMissingVersion: boolean;
  patches: PatchVersionGroup[];
}

const emptyStatusSummary = (): Record<AgentStatus, number> =>
  Object.fromEntries(AgentStatuses.map((status) => [status, 0])) as Record<AgentStatus, number>;

const addStatusSummary = (
  target: Record<AgentStatus, number>,
  source: Record<AgentStatus, number>
) => {
  for (const status of AgentStatuses) {
    target[status] += source[status] ?? 0;
  }
};

/**
 * Groups the per-version agent counts of the API by minor then patch version.
 *
 * - Snapshot and build suffixes are merged into their base version.
 * - Agents that report no version, or one that is not a valid version, go into an unknown group.
 * - Groups are sorted newest first, with the unknown group last.
 * - Badges are only computed when the latest available version is known.
 */
export const groupAgentVersions = (
  versionSummary: AgentVersionSummaryItem[],
  latestVersion?: string
): MinorVersionGroup[] => {
  const latest = latestVersion ? semverCoerce(latestVersion)?.version : undefined;

  const patchesByMinor = new Map<string, Map<string, PatchVersionGroup>>();
  const unknown: MinorVersionGroup = {
    key: 'unknown',
    label: 'Unknown version',
    total: 0,
    statusSummary: emptyStatusSummary(),
    rawVersions: [],
    behindTotal: 0,
    isBehind: false,
    isLatest: false,
    isUnknown: true,
    includesMissingVersion: false,
    patches: [],
  };

  for (const item of versionSummary) {
    const coerced = item.version === UNKNOWN_VERSION ? null : semverCoerce(item.version);

    if (!coerced) {
      unknown.total += item.total;
      addStatusSummary(unknown.statusSummary, item.statusSummary);
      if (item.version === UNKNOWN_VERSION) {
        unknown.includesMissingVersion = true;
      } else {
        unknown.rawVersions.push(item.version);
      }
      continue;
    }

    const minorKey = `${coerced.major}.${coerced.minor}`;
    const patchKey = coerced.version;
    const patches = patchesByMinor.get(minorKey) ?? new Map<string, PatchVersionGroup>();
    patchesByMinor.set(minorKey, patches);

    const patch = patches.get(patchKey) ?? {
      key: patchKey,
      label: patchKey,
      total: 0,
      statusSummary: emptyStatusSummary(),
      rawVersions: [],
      behindTotal: 0,
      isBehind: false,
      isLatest: false,
    };
    patch.total += item.total;
    addStatusSummary(patch.statusSummary, item.statusSummary);
    patch.rawVersions.push(item.version);
    patches.set(patchKey, patch);
  }

  const minorGroups: MinorVersionGroup[] = [];

  for (const [minorKey, patchMap] of patchesByMinor) {
    const patches = [...patchMap.values()].sort((a, b) => semverCompare(b.key, a.key));

    for (const patch of patches) {
      if (latest) {
        patch.isBehind = semverLt(patch.key, latest);
        patch.isLatest = !patch.isBehind;
        patch.behindTotal = patch.isBehind ? patch.total : 0;
      }
    }

    const group: MinorVersionGroup = {
      key: minorKey,
      label: `${minorKey}.x`,
      total: 0,
      statusSummary: emptyStatusSummary(),
      rawVersions: patches.flatMap((patch) => patch.rawVersions),
      behindTotal: patches.reduce((sum, patch) => sum + patch.behindTotal, 0),
      isBehind: patches.some((patch) => patch.isBehind),
      isLatest: Boolean(latest) && patches.every((patch) => patch.isLatest),
      isUnknown: false,
      includesMissingVersion: false,
      patches,
    };
    for (const patch of patches) {
      group.total += patch.total;
      addStatusSummary(group.statusSummary, patch.statusSummary);
    }
    minorGroups.push(group);
  }

  minorGroups.sort((a, b) => semverCompare(`${b.key}.0`, `${a.key}.0`));

  return unknown.total > 0 ? [...minorGroups, unknown] : minorGroups;
};

/** Number of agents that run an older version than the latest available one. */
export const countAgentsBehind = (groups: MinorVersionGroup[]): number =>
  groups.reduce((sum, group) => sum + group.behindTotal, 0);

const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * KQL clause matching the agents of a group. It lists exact versions: ranges and wildcards are
 * not supported on this field.
 */
export const buildVersionKuery = (
  rawVersions: string[],
  { includesMissingVersion = false }: { includesMissingVersion?: boolean } = {}
): string => {
  const clauses: string[] = [];
  if (rawVersions.length > 0) {
    clauses.push(`${VERSION_FIELD} : (${rawVersions.map(quote).join(' or ')})`);
  }
  if (includesMissingVersion) {
    clauses.push(`not ${VERSION_FIELD} : *`);
  }
  if (clauses.length === 0) {
    return '';
  }
  return clauses.length === 1 ? clauses[0] : `(${clauses.join(' or ')})`;
};

/** KQL clause for a group, from the group itself. */
export const buildGroupKuery = (group: MinorVersionGroup | PatchVersionGroup): string =>
  buildVersionKuery(group.rawVersions, {
    includesMissingVersion: 'includesMissingVersion' in group && group.includesMissingVersion,
  });

/**
 * KQL clause for the agents of a group that run an older version than the latest available one.
 * A minor group can hold agents that already run the latest version: those are left out, so an
 * upgrade of the group only targets the agents that can use it.
 */
export const buildUpgradeKuery = (group: MinorVersionGroup | PatchVersionGroup): string => {
  const patches = 'patches' in group ? group.patches : [group];
  return buildVersionKuery(
    patches.filter((patch) => patch.isBehind).flatMap((patch) => patch.rawVersions)
  );
};

/** Adds a clause to an existing KQL query. */
export const combineKuery = (base: string | undefined, clause: string): string => {
  const trimmedBase = base?.trim();
  if (!trimmedBase) return clause;
  if (!clause) return trimmedBase;
  return `(${trimmedBase}) and ${clause}`;
};
