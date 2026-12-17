/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { z, lazySchema } from '@kbn/zod/v4';
import { candidateProposalSchema, MAX_PROPOSALS_PER_RESOLVE } from './resolve_proposals';

export const CHECK_ENDPOINT_PROPOSAL_TARGETS_STEP_ID =
  'alertzero.checkEndpointProposalTargets' as const;

/** Upper bound on host names from each blast-radius source; each one is a Fleet lookup. */
export const MAX_BLAST_RADIUS_HOSTS_PER_SOURCE = 50;

const MAX_HOST_NAME_LENGTH = 2048;
/** Upper bound on the journal line for rejected targets; the journal note itself takes 8000. */
export const MAX_REJECTED_NOTE_LENGTH = 4000;

/**
 * Why a proposal's target is allowed:
 * - `analyzed_host`: the one host the run analyzed;
 * - `cited_alert`: a host an alert of the Attack Discovery names;
 * - `ioc`: a host only the analysis reported as affected;
 * - `cited_alert_and_ioc`: both of the above;
 * - `none`: the action names no endpoint, so there was nothing to check.
 */
export const endpointTargetSourceSchema = lazySchema(() =>
  z.enum(['analyzed_host', 'cited_alert', 'cited_alert_and_ioc', 'ioc', 'none'])
);

export type EndpointTargetSource = z.infer<typeof endpointTargetSourceSchema>;

// `nullish`: a skipped upstream step leaves the workflow expression with nothing to pass.
const hostNames = (description: string) =>
  z
    .array(z.string().max(MAX_HOST_NAME_LENGTH))
    .max(MAX_BLAST_RADIUS_HOSTS_PER_SOURCE)
    .nullish()
    .describe(description);

/** A proposal whose target passed the check, ready for the dedup pass. */
export const checkedEndpointProposalSchema = lazySchema(() =>
  candidateProposalSchema.extend({
    /** Only an action on the analyzed host itself. Always set here. */
    autoApproveEligible: z.boolean(),
    targetSource: endpointTargetSourceSchema,
  })
);

export type CheckedEndpointProposal = z.infer<typeof checkedEndpointProposalSchema>;

export const checkEndpointProposalTargetsInputSchema = lazySchema(() =>
  z.object({
    proposals: z
      .array(candidateProposalSchema)
      .max(MAX_PROPOSALS_PER_RESOLVE)
      .describe('What the endpoint analysis wants to propose.'),
    // Not `min(1)`: a blank name is a host that cannot be resolved, which makes nothing
    // auto-approvable. Rejecting it would fail the step and lose the run's proposals instead.
    analyzedHostName: z
      .string()
      .max(MAX_HOST_NAME_LENGTH)
      .describe('The one host this run analyzed.'),
    citedAlertHostNames: hostNames(
      'Hosts the alerts of the Attack Discovery name. Part of the blast radius.'
    ),
    affectedHostNames: hostNames(
      'Hosts the analysis reported as affected. Part of the blast radius.'
    ),
  })
);

export const checkEndpointProposalTargetsOutputSchema = lazySchema(() =>
  z.object({
    /**
     * The proposals whose targets are the analyzed host or in the blast radius. An action over
     * several endpoints comes back as one proposal per target source.
     */
    proposals: z.array(checkedEndpointProposalSchema),
    /** Targets left out because they are neither the analyzed host nor in the blast radius. */
    rejectedCount: z.number().int().min(0),
    /** The journal line for the rejected targets. Empty when there are none. */
    rejectedNote: z.string().max(MAX_REJECTED_NOTE_LENGTH),
  })
);

export type CheckEndpointProposalTargetsInput = z.infer<
  typeof checkEndpointProposalTargetsInputSchema
>;
export type CheckEndpointProposalTargetsOutput = z.infer<
  typeof checkEndpointProposalTargetsOutputSchema
>;

export const checkEndpointProposalTargetsStepCommonDefinition: CommonStepDefinition<
  typeof checkEndpointProposalTargetsInputSchema,
  typeof checkEndpointProposalTargetsOutputSchema
> = {
  id: CHECK_ENDPOINT_PROPOSAL_TARGETS_STEP_ID,
  label: i18n.translate('xpack.alertzero.workflows.steps.checkEndpointProposalTargets.label', {
    defaultMessage: 'Check endpoint proposal targets',
  }),
  description: i18n.translate(
    'xpack.alertzero.workflows.steps.checkEndpointProposalTargets.description',
    {
      defaultMessage:
        'Check that the endpoints an endpoint analysis wants to act on are the analyzed host or a host in its blast radius, before the proposals are raised.',
    }
  ),
  category: StepCategory.KibanaSecurity,
  stability: 'tech_preview',
  exposure: 'internal',
  inputSchema: checkEndpointProposalTargetsInputSchema,
  outputSchema: checkEndpointProposalTargetsOutputSchema,
  documentation: {
    details: i18n.translate(
      'xpack.alertzero.workflows.steps.checkEndpointProposalTargets.documentation.details',
      {
        defaultMessage:
          'Resolves the analyzed host and the blast-radius hosts to their Elastic Defend agents, then checks every `endpoint_ids` value of every proposal against them. ' +
          'A target on the analyzed host is returned with `autoApproveEligible: true`, so the autonomy level and the action\u2019s own approval policy decide. ' +
          'A target on a blast-radius host is returned with `autoApproveEligible: false`, so an analyst always decides it. ' +
          'Any other target is left out and reported in `rejectedNote`. ' +
          'Each returned proposal states in its comment why its target was allowed. ' +
          'Fails closed: a host that cannot be matched to exactly one agent is not a valid target, and nothing is auto-approvable when the analyzed host cannot be resolved.',
      }
    ),
    examples: [
      `## Check what an endpoint analysis recommended before resolving and proposing it
\`\`\`yaml
- name: check_proposal_targets
  type: ${CHECK_ENDPOINT_PROPOSAL_TARGETS_STEP_ID}
  with:
    proposals: "\${{ steps.analysis.output.structured_output.recommendedActions }}"
    analyzedHostName: "{{ steps.resolve_host.output.host_name }}"
    citedAlertHostNames: "\${{ steps.cited_alert_hosts.output.names }}"
    affectedHostNames: "\${{ steps.affected_hosts.output.names }}"
\`\`\``,
    ],
  },
};
