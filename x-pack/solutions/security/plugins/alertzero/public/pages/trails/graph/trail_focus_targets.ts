/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailNode } from '@kbn/alertzero-common';
import { GRAPH_FOCUS_LABELS } from '../translations';
import { foldConnectors, getFocusGroupNodeIds } from './trail_focus_path';
import { getStartViewNodeIds } from './trail_start_view';

/** A place the view can jump to: the focus alert's group, or the pipeline of a proposal in progress. */
export interface FocusTarget {
  id: string;
  kind: 'alert_group' | 'proposal' | 'origin';
  label: string;
  nodeIds: string[];
}

type ProposalNode = Extract<TrailNode, { type: 'proposal' }>;

const ALERT_GROUP_TARGET_ID = 'alert_group';
const ORIGIN_TARGET_ID = 'origin';

const getProposalLabel = (proposal: ProposalNode): string => {
  // A proposal that is not in progress (closed, rejected, expired...) is not "in progress" either.
  if (proposal.status !== 'in_progress') return GRAPH_FOCUS_LABELS.proposalOpened;
  const proposalStatus = proposal.details?.proposalStatus;
  if (proposalStatus === 'pending') return GRAPH_FOCUS_LABELS.proposalPending;
  if (proposalStatus === 'executing') return GRAPH_FOCUS_LABELS.proposalExecuting;
  return GRAPH_FOCUS_LABELS.proposalInProgress;
};

export interface FocusTargetsOptions {
  /**
   * The proposal the trail was opened from (its root id). Its pipeline is the first target, in
   * progress or not; an id that names no proposal of the trail is ignored.
   */
  proposalId?: string;
}

/**
 * The places the view can jump to, the one the trail opens on first. A group is active when its
 * `proposal` node is `in_progress` (waiting for a person, or its action running); the creation run
 * does not count. A proposal target is its pipeline: the investigation that `opened` it, the run
 * that `created` it, the proposal and its `reviewed_by` review. With a focus alert the first target
 * is the proposal of its group when that is in progress, else the group itself; without one it is the
 * first proposal in progress. The other targets follow in trail order (the group, then the rest of
 * the proposals). With `options.proposalId` the pipeline of that proposal comes first instead
 * (the same target, built the same way, also when the proposal is not in progress), and is not listed
 * twice; the other targets keep their order. The start of the trail (the nodes of the first-nodes view) is always the last target,
 * and the only one when there is neither a focus group nor a proposal in progress; it is left out when
 * another target holds exactly its nodes, and on a trail with no node.
 */
export const getFocusTargets = (
  trail: Trail,
  { proposalId }: FocusTargetsOptions = {}
): FocusTarget[] => {
  const { nodes } = trail;
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const links = foldConnectors(trail);

  const inTrailOrder = (candidateIds: Set<string>): string[] => [
    ...new Set(nodes.filter(({ id }) => candidateIds.has(id)).map(({ id }) => id)),
  ];

  const groupNodeIds = [...new Set(getFocusGroupNodeIds(trail))];
  const groupTarget: FocusTarget[] =
    groupNodeIds.length > 0
      ? [
          {
            id: ALERT_GROUP_TARGET_ID,
            kind: 'alert_group',
            label: GRAPH_FOCUS_LABELS.alertGroup,
            nodeIds: groupNodeIds,
          },
        ]
      : [];

  const toProposalTarget = (
    proposal: ProposalNode
  ): FocusTarget & { rootProposalId: string | undefined } => {
    const pipelineIds = new Set<string>([proposal.id]);
    links.forEach(({ source, target, kind }) => {
      if (
        target === proposal.id &&
        kind === 'opened' &&
        nodesById.get(source)?.type === 'investigation'
      ) {
        pipelineIds.add(source);
      }
      if (
        target === proposal.id &&
        kind === 'created' &&
        nodesById.get(source)?.type === 'proposal_creation'
      ) {
        pipelineIds.add(source);
      }
      if (
        source === proposal.id &&
        kind === 'reviewed_by' &&
        nodesById.get(target)?.type === 'review'
      ) {
        pipelineIds.add(target);
      }
    });

    return {
      id: `proposal:${proposal.id}`,
      kind: 'proposal',
      label: getProposalLabel(proposal),
      nodeIds: inTrailOrder(pipelineIds),
      rootProposalId: proposal.details?.rootProposalId,
    };
  };

  const proposalTargets = nodes
    .filter(
      (node): node is ProposalNode => node.type === 'proposal' && node.status === 'in_progress'
    )
    .map(toProposalTarget);

  // The proposals the candidate decisions of the focus group point at.
  const groupIds = new Set(groupNodeIds);
  const groupProposalIds = new Set(
    nodes.flatMap((node) =>
      node.type === 'triage_decision' &&
      groupIds.has(node.id) &&
      node.details?.outcome === 'proposal_candidate' &&
      node.details.proposalId !== undefined
        ? [node.details.proposalId]
        : []
    )
  );
  const initialProposal = proposalTargets.find(
    ({ rootProposalId }) => rootProposalId !== undefined && groupProposalIds.has(rootProposalId)
  );

  const toTarget = ({ rootProposalId, ...target }: ReturnType<typeof toProposalTarget>) => target;
  const targets: FocusTarget[] = [...groupTarget, ...proposalTargets.map(toTarget)];
  const initialId =
    groupTarget.length === 0
      ? targets[0]?.id
      : initialProposal
        ? initialProposal.id
        : ALERT_GROUP_TARGET_ID;
  const initial = targets.find(({ id }) => id === initialId);
  const byInitial = initial
    ? [initial, ...targets.filter((target) => target !== initial)]
    : targets;

  // The proposal the trail was opened from takes the first place, whether or not it is in progress.
  const openedProposal =
    proposalId === undefined
      ? undefined
      : nodes.find(
          (node): node is ProposalNode =>
            node.type === 'proposal' && node.details?.rootProposalId === proposalId
        );
  const openedTarget = openedProposal && toTarget(toProposalTarget(openedProposal));
  const ordered = openedTarget
    ? [openedTarget, ...byInitial.filter(({ id }) => id !== openedTarget.id)]
    : byInitial;

  // The start of the trail ends the cycle, unless it holds no node or the same nodes as another target.
  const startNodeIds = getStartViewNodeIds(trail);
  const isSameView = ({ nodeIds }: FocusTarget): boolean =>
    nodeIds.length === startNodeIds.length && nodeIds.every((id) => startNodeIds.includes(id));
  const origin: FocusTarget[] =
    startNodeIds.length > 0 && !ordered.some(isSameView)
      ? [
          {
            id: ORIGIN_TARGET_ID,
            kind: 'origin',
            label: GRAPH_FOCUS_LABELS.origin,
            nodeIds: startNodeIds,
          },
        ]
      : [];

  return [...ordered, ...origin];
};
