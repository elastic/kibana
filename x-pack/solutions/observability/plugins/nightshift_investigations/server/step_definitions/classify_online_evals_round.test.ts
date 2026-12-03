/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { NightshiftTelemetryClient } from '../telemetry';
import { classifyOnlineEvalsRoundStepDefinition } from './classify_online_evals_round';

jest.mock('@kbn/workflows-extensions/server', () => ({
  createServerStepDefinition: jest.fn((definition) => definition),
}));

const RUN_STARTED_AT = '2026-10-27T12:00:00.000Z';
const BEFORE_RUN = '2026-10-27T11:00:00.000Z';
const DURING_RUN = '2026-10-27T12:00:05.000Z';

const run = async ({
  rounds = [] as Array<{ id: string; started_at: string }>,
  followUp,
  evalsAvailable = true,
  paused = false,
  readable = true,
}: {
  rounds?: Array<{ id: string; started_at: string }>;
  followUp?: string;
  evalsAvailable?: boolean;
  paused?: boolean;
  readable?: boolean;
}) => {
  const telemetry = { reportOnlineEvalsStepFailed: jest.fn() };
  const definition = classifyOnlineEvalsRoundStepDefinition({
    getAgentBuilder: () =>
      ({
        conversations: {
          getScopedClient: async () => ({
            get: async () => {
              if (!readable) throw new Error('not found');
              return { rounds, attachments: [] };
            },
          }),
        },
      }) as unknown as AgentBuilderPluginStart,
    isEvalsAvailable: () => evalsAvailable,
    isPaused: () => paused,
    telemetry: telemetry as unknown as NightshiftTelemetryClient,
  }) as unknown as {
    handler: (context: unknown) => Promise<{ output: Record<string, unknown> }>;
  };
  const { output } = await definition.handler({
    input: {
      investigation_id: 'inv-1',
      investigation_started_at: RUN_STARTED_AT,
      ...(followUp ? { follow_up: followUp } : {}),
    },
    logger: { warn: jest.fn() },
    contextManager: {
      getFakeRequest: jest.fn().mockReturnValue({}),
      getContext: jest.fn().mockReturnValue({
        workflow: { spaceId: 'ops' },
        execution: { id: 'investigation-exec-1' },
      }),
    },
  });
  return { output, telemetry };
};

describe('classifyOnlineEvalsRoundStepDefinition', () => {
  it.each([
    ['skips when the evals plugin is unavailable', { evalsAvailable: false }, 'evals_unavailable'],
    ['skips while the kill switch is on', { paused: true }, 'paused'],
    ['skips when the run created no round', {}, 'no_round'],
    [
      'skips a follow-up round',
      {
        rounds: [
          { id: 'round-1', started_at: BEFORE_RUN },
          { id: 'round-2', started_at: DURING_RUN },
        ],
      },
      'follow_up_not_scored',
    ],
  ])('%s', async (_case, options, skipReason) => {
    const { output } = await run(options);

    expect(output).toMatchObject({ should_score: false, skip_reason: skipReason });
  });

  it.each([
    ['a first round', { rounds: [{ id: 'round-1', started_at: DURING_RUN }] }, 'initial'],
    [
      'an alert recovery',
      {
        followUp: 'alert_recovered',
        rounds: [
          { id: 'round-1', started_at: BEFORE_RUN },
          { id: 'round-2', started_at: DURING_RUN },
        ],
      },
      'alert_recovery',
    ],
  ])('scores %s', async (_case, options, roundKind) => {
    const { output } = await run(options);

    expect(output).toMatchObject({ should_score: true, round_kind: roundKind });
  });

  it('reports instead of failing the run when the investigation cannot be read', async () => {
    const { output, telemetry } = await run({ readable: false });

    expect(output).toMatchObject({ should_score: false, skip_reason: 'classification_failed' });
    expect(telemetry.reportOnlineEvalsStepFailed).toHaveBeenCalledWith(
      expect.objectContaining({ step: 'classify_round', code: 'investigation_unavailable' })
    );
  });
});
