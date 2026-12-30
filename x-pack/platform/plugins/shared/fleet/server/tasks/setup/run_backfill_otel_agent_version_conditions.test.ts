/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';

import { agentPolicyService, appContextService, packagePolicyService } from '../../services';
import type { AgentPolicy, PackagePolicy } from '../../types';

import { runBackfillOtelAgentVersionConditions } from './run_backfill_otel_agent_version_conditions';

jest.mock('../../services/package_policy');
jest.mock('../../services/agent_policy');
jest.mock('../../services/app_context');

const mockPackagePolicies = (packagePolicies: Array<Partial<PackagePolicy>>) => {
  jest.mocked(packagePolicyService.fetchAllItems).mockResolvedValueOnce(
    (async function* () {
      yield packagePolicies as PackagePolicy[];
    })()
  );
};

const otelInput = (enabled: boolean) => ({ type: 'otelcol', enabled, streams: [] });

describe('runBackfillOtelAgentVersionConditions', () => {
  const logger = loggingSystemMock.createLogger();
  const signal = new AbortController().signal;
  const spaceSoClient = {};

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(appContextService.getInternalUserSOClientWithoutSpaceExtension)
      .mockReturnValue({} as any);
    jest.mocked(appContextService.getInternalUserESClient).mockReturnValue({} as any);
    jest
      .mocked(appContextService.getInternalUserSOClientForSpaceId)
      .mockReturnValue(spaceSoClient as any);
  });

  it('bumps the agent policies with OpenTelemetry collector inputs that do not have the flag', async () => {
    mockPackagePolicies([
      { policy_ids: ['policy-1', 'policy-2'], inputs: [otelInput(true)] },
      { policy_ids: ['policy-3'], inputs: [otelInput(false)] },
      { policy_ids: ['policy-4'], inputs: [{ type: 'logfile', enabled: true, streams: [] }] },
    ]);
    jest.mocked(agentPolicyService.getByIds).mockResolvedValueOnce([
      { id: 'policy-1', has_agent_version_conditions: true, space_ids: ['default'] },
      { id: 'policy-2', has_agent_version_conditions: false, space_ids: ['space-a'] },
    ] as AgentPolicy[]);

    await runBackfillOtelAgentVersionConditions({ signal, logger });

    expect(agentPolicyService.getByIds).toHaveBeenCalledWith(
      expect.anything(),
      [
        { id: 'policy-1', spaceId: '*' },
        { id: 'policy-2', spaceId: '*' },
      ],
      expect.objectContaining({ ignoreMissing: true })
    );
    expect(appContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalledWith('space-a');
    expect(agentPolicyService.bumpRevision).toHaveBeenCalledTimes(1);
    expect(agentPolicyService.bumpRevision).toHaveBeenCalledWith(
      spaceSoClient,
      expect.anything(),
      'policy-2',
      { asyncDeploy: true }
    );
  });

  it('does nothing without OpenTelemetry collector inputs', async () => {
    mockPackagePolicies([
      { policy_ids: ['policy-1'], inputs: [{ type: 'logfile', enabled: true, streams: [] }] },
    ]);

    await runBackfillOtelAgentVersionConditions({ signal, logger });

    expect(agentPolicyService.getByIds).not.toHaveBeenCalled();
    expect(agentPolicyService.bumpRevision).not.toHaveBeenCalled();
  });

  it('continues with the other agent policies when one fails', async () => {
    mockPackagePolicies([{ policy_ids: ['policy-1', 'policy-2'], inputs: [otelInput(true)] }]);
    jest.mocked(agentPolicyService.getByIds).mockResolvedValueOnce([
      { id: 'policy-1', space_ids: ['default'] },
      { id: 'policy-2', space_ids: ['default'] },
    ] as AgentPolicy[]);
    jest.mocked(agentPolicyService.bumpRevision).mockRejectedValueOnce(new Error('boom'));

    await runBackfillOtelAgentVersionConditions({ signal, logger });

    expect(agentPolicyService.bumpRevision).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to set has_agent_version_conditions on agent policy policy-1',
      expect.anything()
    );
  });
});
