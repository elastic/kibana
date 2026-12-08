/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// PoC: feature groups for claim fairness.
//
// A group is a set of task types that should share claim capacity as one unit, so a flood
// from one feature (e.g. workflows) does not starve another (e.g. alerting) within the same
// priority tier. Every group gets an equal share: nobody has measured which feature should
// get more of a node than another, so a first version does not bake in a guess.
//
// Matching is by longest matching prefix, so `alerting:` matches every rule type without
// listing each one. Anything that matches nothing falls into the default group.

export const DEFAULT_GROUP = 'default';

export interface ClaimGroupDefinition {
  // task types starting with any of these prefixes belong to this group
  prefixes: string[];
}

export type ClaimGroupsConfig = Record<string, ClaimGroupDefinition>;

export const DEFAULT_CLAIM_GROUPS: ClaimGroupsConfig = {
  alerting: {
    prefixes: ['alerting:', 'alerting_v2:', 'ad_hoc_run-backfill'],
  },
  actions: {
    // longer than the alerting_v2: prefix above, so the longest-prefix rule still sends the
    // dispatcher to actions rather than alerting
    prefixes: ['actions:', 'alerting_v2:dispatcher'],
  },
  workflows: {
    prefixes: ['workflow:'],
  },
  agents: {
    prefixes: ['agent-builder:'],
  },
  reporting: {
    prefixes: ['report:'],
  },
  fleet: {
    prefixes: ['fleet:', 'Fleet-'],
  },
  entity_analytics: {
    prefixes: ['entity_store:', 'entity_analytics:'],
  },
  [DEFAULT_GROUP]: { prefixes: [] },
};

interface CompiledGroups {
  // [prefix, group name], sorted by prefix length descending so the longest match wins
  byPrefix: Array<[string, string]>;
  groupNames: string[];
}

function compileGroups(groups: ClaimGroupsConfig): CompiledGroups {
  const byPrefix: Array<[string, string]> = [];
  const groupNames = Object.keys(groups);

  for (const [groupName, definition] of Object.entries(groups)) {
    for (const prefix of definition.prefixes) {
      byPrefix.push([prefix, groupName]);
    }
  }

  byPrefix.sort(([a], [b]) => b.length - a.length);

  if (!groupNames.includes(DEFAULT_GROUP)) {
    groupNames.push(DEFAULT_GROUP);
  }

  return { byPrefix, groupNames };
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
