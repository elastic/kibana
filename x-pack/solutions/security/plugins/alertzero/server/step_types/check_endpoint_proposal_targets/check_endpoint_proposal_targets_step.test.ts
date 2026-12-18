/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CHECK_ENDPOINT_PROPOSAL_TARGETS_STEP_ID,
  MAX_BLAST_RADIUS_HOSTS_PER_SOURCE,
  type CheckEndpointProposalTargetsOutput,
} from '../../../common/step_types/check_endpoint_proposal_targets';
import { getCheckEndpointProposalTargetsStepDefinition } from './check_endpoint_proposal_targets_step';

const ISOLATE = 'system-security-action-isolate-host';
/** Host name to the agent Fleet has for it. A name that is not here is not enrolled. */
const AGENTS: Record<string, string> = {
  'web-01': 'agent-web01',
  'dc-01': 'agent-dc01',
  'file-01': 'agent-file01',
};

const isolate = (...endpointIds: string[]) => ({
  actionWorkflowId: ISOLATE,
  actionInput: { endpoint_ids: endpointIds },
  title: 'Isolate hosts',
  comment: 'Ransomware is encrypting files.',
});

describe(`${CHECK_ENDPOINT_PROPOSAL_TARGETS_STEP_ID} step`, () => {
  const resolveHostEnrollment = jest.fn();
  const getResolveHostEnrollment = jest.fn(() => resolveHostEnrollment);

  const run = async (input: unknown) => {
    const result = await getCheckEndpointProposalTargetsStepDefinition({
      getResolveHostEnrollment,
    }).handler({
      input,
      contextManager: { getContext: () => ({ workflow: { spaceId: 'soc' } }) },
    } as never);
    return result.output as CheckEndpointProposalTargetsOutput;
  };

  const summary = ({ proposals }: CheckEndpointProposalTargetsOutput) =>
    proposals.map(({ actionInput, targetSource, autoApproveEligible }) => [
      actionInput?.endpoint_ids,
      targetSource,
      autoApproveEligible,
    ]);

  beforeEach(() => {
    jest.clearAllMocks();
    resolveHostEnrollment.mockImplementation(async (hostName: string) =>
      AGENTS[hostName] === undefined
        ? { enrolled: false }
        : {
            enrolled: true,
            agentId: AGENTS[hostName],
            capabilities: [],
            capabilitiesSource: 'unavailable',
          }
    );
  });

  it('sorts each target into analyzed host, blast radius, or not proposed', async () => {
    const output = await run({
      proposals: [isolate('agent-web01', 'agent-dc01', 'agent-file01', 'agent-unrelated')],
      analyzedHostName: 'web-01',
      citedAlertHostNames: ['web-01', 'dc-01'],
      affectedHostNames: ['file-01'],
    });

    expect(summary(output)).toEqual([
      [['agent-web01'], 'analyzed_host', true],
      [['agent-dc01'], 'cited_alert', false],
      [['agent-file01'], 'ioc', false],
    ]);
    expect(output.rejectedCount).toBe(1);
    expect(output.rejectedNote).toContain('(endpoint `agent-unrelated`)');
  });

  it('resolves the hosts in the workflow space', async () => {
    await run({
      proposals: [isolate('agent-web01')],
      analyzedHostName: 'web-01',
      citedAlertHostNames: ['web-01', ' dc-01 ', 'dc-01', ''],
      affectedHostNames: ['dc-01'],
    });

    expect(getResolveHostEnrollment).toHaveBeenCalledWith('soc');
    // Trimmed and looked up once per name, however many sources name it; a blank name is
    // never asked.
    expect(resolveHostEnrollment.mock.calls.map(([hostName]) => hostName)).toEqual([
      'web-01',
      'dc-01',
    ]);
  });

  // A host name is only a name: an attacker can put any name in the telemetry, but the
  // endpoint must be the agent Fleet has for a host the workflow itself named.
  it('does not accept an endpoint for a host Fleet cannot match to exactly one agent', async () => {
    const output = await run({
      proposals: [isolate('agent-ghost')],
      analyzedHostName: 'web-01',
      affectedHostNames: ['ghost-01'],
    });

    expect(output.proposals).toEqual([]);
    expect(output.rejectedCount).toBe(1);
  });

  it('auto-approves nothing when the analyzed host cannot be resolved, and says so', async () => {
    const output = await run({
      proposals: [isolate('agent-web01', 'agent-dc01')],
      analyzedHostName: 'unknown-host',
      citedAlertHostNames: ['dc-01'],
    });

    expect(summary(output)).toEqual([[['agent-dc01'], 'cited_alert', false]]);
    expect(output.rejectedNote).toContain(
      '`unknown-host` itself could not be matched to exactly one enrolled Elastic Defend agent'
    );
  });

  it('keeps each source apart when one lookup serves several of them', async () => {
    const output = await run({
      proposals: [isolate('agent-web01', 'agent-dc01', 'agent-file01')],
      analyzedHostName: ' web-01 ',
      citedAlertHostNames: ['web-01', 'dc-01'],
      affectedHostNames: ['dc-01', 'file-01'],
    });

    expect(summary(output)).toEqual([
      [['agent-web01'], 'analyzed_host', true],
      [['agent-dc01'], 'cited_alert_and_ioc', false],
      [['agent-file01'], 'ioc', false],
    ]);
    expect(resolveHostEnrollment).toHaveBeenCalledTimes(3);
  });

  it('treats blast-radius lists a skipped step left unset as empty', async () => {
    const output = await run({
      proposals: [isolate('agent-web01', 'agent-dc01')],
      analyzedHostName: 'web-01',
      citedAlertHostNames: null,
    });

    expect(summary(output)).toEqual([[['agent-web01'], 'analyzed_host', true]]);
    expect(output.rejectedCount).toBe(1);
  });

  it('has nothing to say when every target is allowed', async () => {
    const output = await run({ proposals: [isolate('agent-web01')], analyzedHostName: 'web-01' });

    expect(output.rejectedCount).toBe(0);
    expect(output.rejectedNote).toBe('');
  });

  it('rejects input that is not what the schema says', async () => {
    await expect(run({ analyzedHostName: 'web-01' })).rejects.toMatchObject({ type: 'ApiError' });
    await expect(
      run({
        proposals: [],
        analyzedHostName: 'web-01',
        affectedHostNames: Array.from(
          { length: MAX_BLAST_RADIUS_HOSTS_PER_SOURCE + 1 },
          (_, index) => `host-${index}`
        ),
      })
    ).rejects.toMatchObject({ type: 'ApiError' });
    expect(resolveHostEnrollment).not.toHaveBeenCalled();
  });

  it('maps a failed host lookup onto an engine error', async () => {
    resolveHostEnrollment.mockRejectedValue(new Error('boom'));

    await expect(
      run({ proposals: [isolate('agent-web01')], analyzedHostName: 'web-01' })
    ).rejects.toMatchObject({ type: 'ApiError', message: 'boom' });
  });

  // A Fleet outage is not "no such host": dropping the targets would let the run finish as if
  // containment had been considered and found unnecessary.
  it('fails rather than dropping targets when a blast-radius lookup fails', async () => {
    resolveHostEnrollment.mockImplementation(async (hostName: string) => {
      if (hostName === 'dc-01') {
        throw new Error('Fleet agent lookup failed for "dc-01": Fleet unavailable');
      }
      return {
        enrolled: true,
        agentId: AGENTS[hostName],
        capabilities: [],
        capabilitiesSource: 'unavailable',
      };
    });

    await expect(
      run({
        proposals: [isolate('agent-web01', 'agent-dc01')],
        analyzedHostName: 'web-01',
        citedAlertHostNames: ['dc-01'],
      })
    ).rejects.toMatchObject({
      type: 'ApiError',
      message: 'Fleet agent lookup failed for "dc-01": Fleet unavailable',
    });
  });
});
