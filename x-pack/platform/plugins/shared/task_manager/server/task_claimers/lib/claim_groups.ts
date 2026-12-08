/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// PoC: feature groups for the `group_share` claim fairness mode.
//
// A group is a set of task types that should share claim capacity as one unit, so a flood
// from one feature (e.g. workflows) does not starve another (e.g. alerting) within the same
// priority tier. Every group gets an equal share: nobody has measured which feature should
// get more of a node than another, so a first version does not bake in a guess.
//
// Matching is exact type first, then longest matching prefix (so `alerting:siem.eqlRule`
// matches the `alerting:` prefix without listing every rule type). Anything that matches
// nothing falls into the default group.

export const DEFAULT_GROUP = 'default';

export interface ClaimGroupDefinition {
  // exact task type matches, checked before prefixes
  types?: string[];
  // task types starting with any of these prefixes belong to this group
  prefixes?: string[];
}

export type ClaimGroupsConfig = Record<string, ClaimGroupDefinition>;

export const DEFAULT_CLAIM_GROUPS: ClaimGroupsConfig = {
  alerting: {
    types: ['alerting_v2:rule_executor', 'ad_hoc_run-backfill'],
    prefixes: ['alerting:', 'alerting_v2:'],
  },
  actions: {
    types: ['alerting_v2:dispatcher'],
    prefixes: ['actions:'],
  },
  workflows: {
    types: ['workflow:run', 'workflow:resume', 'workflow:scheduled'],
  },
  agents: {
    types: ['agent-builder:run-agent', 'agent-builder:wake-parent'],
  },
  reporting: {
    types: ['report:execute', 'report:execute-scheduled'],
  },
  fleet: {
    prefixes: ['fleet:', 'Fleet-'],
  },
  entity_analytics: {
    prefixes: ['entity_store:', 'entity_analytics:'],
  },
  [DEFAULT_GROUP]: {},
};

interface CompiledGroups {
  // taskType -> group name, for exact matches
  byType: Map<string, string>;
  // [prefix, group name], sorted by prefix length descending so the longest match wins
  byPrefix: Array<[string, string]>;
  groupNames: string[];
}

function compileGroups(groups: ClaimGroupsConfig): CompiledGroups {
  const byType = new Map<string, string>();
  const byPrefix: Array<[string, string]> = [];
  const groupNames = Object.keys(groups);

  for (const [groupName, definition] of Object.entries(groups)) {
    for (const type of definition.types ?? []) {
      byType.set(type, groupName);
    }
    for (const prefix of definition.prefixes ?? []) {
      byPrefix.push([prefix, groupName]);
    }
  }

  byPrefix.sort(([a], [b]) => b.length - a.length);

  if (!groupNames.includes(DEFAULT_GROUP)) {
    groupNames.push(DEFAULT_GROUP);
  }

  return { byType, byPrefix, groupNames };
}

// Merges operator-provided groups with the defaults. A group named in both places is fully
// replaced by the override (not merged field by field), so an operator can narrow or widen
// an existing group's types without fighting the defaults.
export function mergeClaimGroups(
  overrides: ClaimGroupsConfig | undefined
): ClaimGroupsConfig {
  if (!overrides) return DEFAULT_CLAIM_GROUPS;
  return { ...DEFAULT_CLAIM_GROUPS, ...overrides };
}

export class ClaimGroupResolver {
  private readonly compiled: CompiledGroups;
  // taskType -> group name, memoized since the same types are resolved every claim cycle
  private readonly cache = new Map<string, string>();

  constructor(groups: ClaimGroupsConfig = DEFAULT_CLAIM_GROUPS) {
    this.compiled = compileGroups(groups);
  }

  public getGroup(taskType: string): string {
    const cached = this.cache.get(taskType);
    if (cached) return cached;

    const exact = this.compiled.byType.get(taskType);
    if (exact) {
      this.cache.set(taskType, exact);
      return exact;
    }

    for (const [prefix, groupName] of this.compiled.byPrefix) {
      if (taskType.startsWith(prefix)) {
        this.cache.set(taskType, groupName);
        return groupName;
      }
    }

    this.cache.set(taskType, DEFAULT_GROUP);
    return DEFAULT_GROUP;
  }

  public getGroupNames(): string[] {
    return [...this.compiled.groupNames];
  }

  // every task type that maps to this group, out of the candidates passed in
  public filterTypesByGroup(taskTypes: string[], groupName: string): string[] {
    return taskTypes.filter((type) => this.getGroup(type) === groupName);
  }
}
