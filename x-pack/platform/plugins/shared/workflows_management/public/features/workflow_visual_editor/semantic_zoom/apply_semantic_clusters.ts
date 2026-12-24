/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Step, WorkflowYaml } from '@kbn/workflows';
import { isStep, visitStepChildSlots, walkStepTree } from '@kbn/workflows';
import { hashString } from './hash_string';
import type { TagId } from './tag_taxonomy';
import { TAG_LABELS } from './tag_taxonomy';

/** 0 shows the workflow as written; 1 folds runs of same-tag steps; 2 also folds whole subtrees. */
export type SemanticLevel = 0 | 1 | 2;

/** Prefix of every virtual section name. No user step name starts with it. */
export const VIRTUAL_SECTION_PREFIX = '__sz_';

export const isVirtualSectionName = (name: string | undefined): boolean =>
  name?.startsWith(VIRTUAL_SECTION_PREFIX) ?? false;

export interface SemanticCluster {
  /** Name of the virtual section standing in for the members. */
  readonly id: string;
  readonly tag: TagId;
  /** The sibling steps the cluster replaces, in order. */
  readonly memberNames: readonly string[];
  /** All steps hidden by the cluster, at any depth. */
  readonly stepCount: number;
}

export interface ApplySemanticClustersParams {
  readonly workflow: WorkflowYaml;
  readonly level: SemanticLevel;
  readonly tagOf: (step: Step) => TagId;
  readonly describe: (cluster: SemanticCluster) => string;
  /** Fewest adjacent steps worth a card. */
  readonly minMembers?: number;
  /** At level 2, fewest hidden steps that make a lone compound step worth a card. */
  readonly minCompoundSteps?: number;
}

export interface SemanticView {
  /** An in-memory copy with a collapsed-ready `section` around each cluster. The input is not changed. */
  readonly workflow: WorkflowYaml;
  readonly clusters: readonly SemanticCluster[];
}

const getChildren = (step: Step): Step[] => {
  const all: Step[] = [];
  visitStepChildSlots(step, (_slot, children) => all.push(...children));
  return all;
};

const hasChildren = (step: Step): boolean => getChildren(step).length > 0;

/** The tag most of the step's leaf descendants carry; the step's own tag when it has none. */
const getDominantTag = (step: Step, tagOf: (step: Step) => TagId): TagId => {
  if (!hasChildren(step)) return tagOf(step);
  const counts = new Map<TagId, number>();
  walkStepTree(getChildren(step), (descendant) => {
    if (hasChildren(descendant)) return;
    const tag = tagOf(descendant);
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  });
  let best: TagId | undefined;
  for (const [tag, count] of counts) {
    if (best === undefined || count > (counts.get(best) ?? 0)) best = tag;
  }
  return best ?? tagOf(step);
};

const countDescendants = (step: Step): number => {
  let count = 0;
  walkStepTree(getChildren(step), () => {
    count += 1;
  });
  return count;
};

/**
 * Returns `step` with each of its child lists passed through `mapList`. Returns `step` itself
 * when no list changed, so an untouched subtree keeps its identity.
 */
const mapChildLists = (step: Step, mapList: (steps: Step[]) => Step[]): Step => {
  const record = step as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };
  let changed = false;

  const mapRaw = (raw: unknown): Step[] | undefined => {
    if (!Array.isArray(raw)) return undefined;
    const steps = raw.filter(isStep);
    const mapped = mapList(steps);
    return mapped === steps ? undefined : mapped;
  };

  for (const key of ['steps', 'else', 'default'] as const) {
    const mapped = mapRaw(record[key]);
    if (mapped) {
      next[key] = mapped;
      changed = true;
    }
  }
  for (const key of ['branches', 'cases'] as const) {
    const raw = record[key];
    let listChanged = false;
    const items = Array.isArray(raw)
      ? raw.map((item: { steps?: unknown }) => {
          const mapped = mapRaw(item?.steps);
          if (!mapped) return item;
          listChanged = true;
          return { ...item, steps: mapped };
        })
      : raw;
    if (listChanged) {
      next[key] = items;
      changed = true;
    }
  }
  return changed ? (next as Step) : step;
};

/**
 * Folds runs of adjacent steps that share a tag into one collapsed-ready section each, and says
 * which sections it made. Only steps next to each other in one list are ever grouped, because
 * that is all a section can hold. Sections never nest, so nothing is added inside a real section.
 */
export const applySemanticClusters = ({
  workflow,
  level,
  tagOf,
  describe,
  minMembers = 2,
  minCompoundSteps = 4,
}: ApplySemanticClustersParams): SemanticView => {
  if (level === 0) return { workflow, clusters: [] };

  const clusters: SemanticCluster[] = [];

  const wrap = (members: Step[], tag: TagId): Step => {
    const memberNames = members.map((member) => member.name);
    const stepCount = members.reduce((sum, member) => sum + 1 + countDescendants(member), 0);
    const cluster: SemanticCluster = {
      id: `${VIRTUAL_SECTION_PREFIX}${hashString(memberNames.join('\u0000'))}`,
      tag,
      memberNames,
      stepCount,
    };
    clusters.push(cluster);
    return {
      name: cluster.id,
      type: 'section',
      title: TAG_LABELS[tag],
      description: describe(cluster),
      steps: members,
    } as Step;
  };

  // What may join a run, and the tag it joins under. Level 1 takes plain steps only.
  const getMemberTag = (step: Step): TagId | undefined => {
    if (level === 1) {
      return hasChildren(step) || step.type === 'section' ? undefined : tagOf(step);
    }
    return getDominantTag(step, tagOf);
  };

  const processList = (steps: Step[]): Step[] => {
    const result: Step[] = [];
    let changed = false;
    let index = 0;

    while (index < steps.length) {
      const first = steps[index];
      const tag = getMemberTag(first);

      let end = index + 1;
      if (tag !== undefined) {
        while (end < steps.length && getMemberTag(steps[end]) === tag) end += 1;
      }
      const run = steps.slice(index, end);
      const isLoneBigCompound =
        level === 2 && run.length === 1 && countDescendants(first) >= minCompoundSteps;

      if (tag !== undefined && (run.length >= minMembers || isLoneBigCompound)) {
        result.push(wrap(run, tag));
        changed = true;
      } else {
        // Not grouped here: look inside it instead. A real section is left as it is.
        const inner =
          first.type === 'section' || !hasChildren(first)
            ? first
            : mapChildLists(first, processList);
        if (inner !== first) changed = true;
        result.push(inner);
        end = index + 1;
      }
      index = end;
    }
    return changed ? result : steps;
  };

  const steps = processList((workflow.steps ?? []) as Step[]);
  return {
    workflow: steps === workflow.steps ? workflow : ({ ...workflow, steps } as WorkflowYaml),
    clusters,
  };
};
