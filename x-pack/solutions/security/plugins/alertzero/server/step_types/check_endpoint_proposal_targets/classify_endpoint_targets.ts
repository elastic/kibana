/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_COMMENT_LENGTH } from '@kbn/proposals-common';
import {
  MAX_REJECTED_NOTE_LENGTH,
  type CheckedEndpointProposal,
  type EndpointTargetSource,
} from '../../../common/step_types/check_endpoint_proposal_targets';
import type { CandidateProposal } from '../../../common/step_types/resolve_proposals';

/** The agents a run may act on, each set resolved in code from a host name. */
export interface EndpointTargetScope {
  /** The Elastic Defend agent of the analyzed host. Absent when it could not be resolved. */
  analyzedAgentId?: string;
  /** Agents of the hosts the Attack Discovery's alerts name. */
  citedAlertAgentIds: ReadonlySet<string>;
  /** Agents of the hosts the analysis reported as affected. */
  affectedAgentIds: ReadonlySet<string>;
}

/** A target that is neither the analyzed host nor in the blast radius. */
export interface RejectedEndpointTarget {
  title?: string;
  actionWorkflowId: string;
  endpointId: string;
}

const MAX_NOTED_TARGETS = 10;
const MAX_NOTED_VALUE_LENGTH = 120;

/** Which allowed set an endpoint is in, or `undefined` when it is in none. */
export const classifyEndpointTarget = (
  endpointId: unknown,
  { analyzedAgentId, citedAlertAgentIds, affectedAgentIds }: EndpointTargetScope
): Exclude<EndpointTargetSource, 'none'> | undefined => {
  if (typeof endpointId !== 'string') {
    return undefined;
  }
  if (endpointId === analyzedAgentId) {
    return 'analyzed_host';
  }
  const cited = citedAlertAgentIds.has(endpointId);
  const affected = affectedAgentIds.has(endpointId);
  if (cited && affected) {
    return 'cited_alert_and_ioc';
  }
  if (cited) {
    return 'cited_alert';
  }
  return affected ? 'ioc' : undefined;
};

/**
 * The first line of a proposal's comment. Written here rather than by the agent, so the analyst
 * can tell a target an alert names from one only the agent's reading of the telemetry supports.
 */
export const describeTargetSource = (
  source: EndpointTargetSource,
  analyzedHostName: string
): string => {
  switch (source) {
    case 'analyzed_host':
      return `**Target check:** the target is the analyzed host \`${analyzedHostName}\`.`;
    case 'cited_alert':
      return "**Target check:** the target is not the analyzed host. It is a host that the Attack Discovery's alerts name. This action always needs approval.";
    case 'cited_alert_and_ioc':
      return "**Target check:** the target is not the analyzed host. It is a host that the Attack Discovery's alerts name and that the analysis reported as affected. This action always needs approval.";
    case 'ioc':
      return '**Target check:** the target is not the analyzed host. Only the analysis reported it as affected; no alert of the Attack Discovery names it. This action always needs approval.';
    case 'none':
      return '**Target check:** this action names no endpoint, so its target could not be checked. This action always needs approval.';
  }
};

const withTargetLine = (line: string, { comment, title }: CandidateProposal): string =>
  `${line}\n\n${comment ?? title ?? ''}`.trim().slice(0, MAX_COMMENT_LENGTH);

/**
 * Checks every endpoint of every proposal against the scope, before anything is deduplicated or
 * raised. The agent names these targets, and it reads telemetry an attacker can write, so each
 * one has to be an agent this code resolved itself.
 *
 * An action over several endpoints becomes one proposal per target source, so the analyzed host
 * is never auto-approved together with another host, and each comment states one reason. An
 * action that names no endpoint is kept, never auto-approvable.
 */
export const checkEndpointProposalTargets = ({
  proposals,
  scope,
  analyzedHostName,
}: {
  proposals: CandidateProposal[];
  scope: EndpointTargetScope;
  analyzedHostName: string;
}): { proposals: CheckedEndpointProposal[]; rejected: RejectedEndpointTarget[] } => {
  const checked: CheckedEndpointProposal[] = [];
  const rejected: RejectedEndpointTarget[] = [];

  for (const proposal of proposals) {
    const { actionWorkflowId, actionInput, title } = proposal;
    const endpointIds = actionInput?.endpoint_ids;
    if (!Array.isArray(endpointIds) || endpointIds.length === 0) {
      checked.push({
        ...proposal,
        comment: withTargetLine(describeTargetSource('none', analyzedHostName), proposal),
        autoApproveEligible: false,
        targetSource: 'none',
      });
      continue;
    }

    const bySource = new Map<Exclude<EndpointTargetSource, 'none'>, string[]>();
    for (const endpointId of new Set<unknown>(endpointIds)) {
      const source = classifyEndpointTarget(endpointId, scope);
      if (source === undefined) {
        rejected.push({ title, actionWorkflowId, endpointId: String(endpointId) });
      } else {
        bySource.set(source, [...(bySource.get(source) ?? []), endpointId as string]);
      }
    }
    for (const [source, ids] of bySource) {
      checked.push({
        ...proposal,
        actionInput: { ...actionInput, endpoint_ids: ids },
        comment: withTargetLine(describeTargetSource(source, analyzedHostName), proposal),
        autoApproveEligible: source === 'analyzed_host',
        targetSource: source,
      });
    }
  }

  return { proposals: checked, rejected };
};

// The journal is read back by later agent rounds, and both values come from the agent.
const noted = (value: string): string =>
  value
    .replace(/[`\r\n]+/g, ' ')
    .trim()
    .slice(0, MAX_NOTED_VALUE_LENGTH);

/** The journal line for the targets that were not proposed. Empty when there are none. */
export const buildRejectedTargetsNote = ({
  rejected,
  analyzedHostName,
  analyzedHostResolved,
}: {
  rejected: RejectedEndpointTarget[];
  analyzedHostName: string;
  analyzedHostResolved: boolean;
}): string => {
  if (rejected.length === 0) {
    return '';
  }
  const lines = rejected
    .slice(0, MAX_NOTED_TARGETS)
    .map(
      ({ title, actionWorkflowId, endpointId }) =>
        `- ${noted(title ?? actionWorkflowId)} (endpoint \`${noted(endpointId)}\`)`
    );
  const more = rejected.length - lines.length;
  return [
    `Endpoint analysis of \`${analyzedHostName}\` recommended ${rejected.length} action target(s) that were not proposed. ` +
      `Each names an endpoint that is not \`${analyzedHostName}\`, not a host that the Attack Discovery's alerts name, and not a host that the analysis reported as affected.` +
      (analyzedHostResolved
        ? ''
        : ` \`${analyzedHostName}\` itself could not be matched to exactly one enrolled Elastic Defend agent, so actions on it could not be confirmed.`),
    ...lines,
    ...(more > 0 ? [`- and ${more} more`] : []),
  ]
    .join('\n')
    .slice(0, MAX_REJECTED_NOTE_LENGTH);
};
