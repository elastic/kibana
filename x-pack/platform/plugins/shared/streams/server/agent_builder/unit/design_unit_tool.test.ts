/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { ToolHandlerContext } from '@kbn/agent-builder-server/tools/handler';
import type { StreamsUnit } from '@kbn/streams-schema';
import { STREAMS_UNIT_DRAFT_UI_EVENT } from '../../../common/unit_copilot';
import type { StreamsUnitAttachmentData } from '../../../common/unit_copilot';
import { StatusError } from '../../lib/streams/errors/status_error';
import { COMMIT_UNIT_TOOL } from '../../lib/unit_copilot/design_unit_prompt';
import { createMockToolContext, invokeHandler } from '../utils/test_helpers';
import { createDesignUnitTool, describeProgress } from './design_unit_tool';
import { createUnitToolDeps, draftUnit, savedUnit, unitAttachment } from './test_helpers';

const mockGetUnitOrEmpty = jest.fn();
const mockValidateUpsert = jest.fn();

jest.mock('../../lib/saved_objects/streams_unit_service', () => ({
  StreamsUnitService: jest.fn().mockImplementation(() => ({
    getUnitOrEmpty: mockGetUnitOrEmpty,
    validateUpsert: mockValidateUpsert,
  })),
}));

type UnitConfiguration = StreamsUnit.Configuration;

const INSTRUCTION = 'Send the OTLP logs to a new index for checkout';

const modelTurn = (
  unit: UnitConfiguration,
  summary = 'Stores the OTLP logs in a new index.',
  leftOut?: Array<{ type: string; name: string }>
) => ({
  content: '',
  toolCalls: [
    {
      toolCallId: 'call-1',
      function: {
        name: COMMIT_UNIT_TOOL,
        arguments: {
          unit_yaml: YAML.stringify(unit),
          summary,
          ...(leftOut ? { left_out: leftOut } : {}),
        },
      },
    },
  ],
  tokens: { prompt: 1, completion: 1, total: 2 },
});

const mapShows = (
  overrides: Partial<StreamsUnitAttachmentData> = {}
): StreamsUnitAttachmentData => ({
  unit_id: 'default',
  unit: savedUnit,
  has_unsaved_changes: false,
  can_edit: true,
  ...overrides,
});

const setup = ({
  attachment,
  turns = [modelTurn(draftUnit)],
  ...access
}: {
  attachment?: StreamsUnitAttachmentData;
  turns?: Array<ReturnType<typeof modelTurn>>;
  canvasEnabled?: boolean;
  hasPrivilege?: boolean;
} = {}) => {
  const { deps, checkPrivileges } = createUnitToolDeps(access);
  const prompt = jest.fn();
  for (const turn of turns) {
    prompt.mockResolvedValueOnce(turn);
  }

  const context = createMockToolContext();
  const modelProvider = context.modelProvider as jest.Mocked<ToolHandlerContext['modelProvider']>;
  modelProvider.getDefaultModel.mockResolvedValue({ inferenceClient: { prompt } } as never);

  const attachments = context.attachments as jest.Mocked<ToolHandlerContext['attachments']>;
  const { active, snapshot } = attachment
    ? unitAttachment(attachment)
    : { active: [], snapshot: undefined };
  attachments.getActive.mockReturnValue(active as never);
  attachments.get.mockReturnValue(snapshot as never);

  const events = context.events as jest.Mocked<ToolHandlerContext['events']>;
  const run = (input: { instruction?: string; unit_id?: string } = {}) =>
    invokeHandler(createDesignUnitTool(deps), { instruction: INSTRUCTION, ...input }, context);

  return { run, prompt, events, attachments, checkPrivileges };
};

const onlyResult = (output: Awaited<ReturnType<ReturnType<typeof setup>['run']>>) => {
  if (!('results' in output)) {
    throw new Error('Expected tool results');
  }
  const [result] = output.results;
  return { type: result.type, data: result.data as Record<string, unknown> };
};

describe('design unit tool', () => {
  beforeEach(() => {
    mockGetUnitOrEmpty.mockReset().mockResolvedValue({ unit: savedUnit, ui_metadata: {} });
    mockValidateUpsert.mockReset().mockResolvedValue({ valid: true, diagnostics: [] });
  });

  it('puts a valid draft on the Map and saves nothing', async () => {
    const { run, events, attachments } = setup({ attachment: mapShows() });

    const { type, data } = onlyResult(await run());

    expect(type).toBe(ToolResultType.other);
    expect(data).toMatchObject({
      unit_id: 'default',
      status: 'proposal_not_applied',
      staged_on_map: true,
      summary: 'Stores the OTLP logs in a new index.',
      needs_setup: [],
      attempts: 1,
    });
    expect(data.changes).toMatchObject({
      destinations: { added: ['es-checkout'], removed: [], changed: [] },
      pipelines: { added: ['checkout-logs'], removed: [], changed: [] },
    });
    expect(data).not.toHaveProperty('unit_yaml');
    expect(events.sendUiEvent).toHaveBeenCalledTimes(1);
    expect(events.sendUiEvent).toHaveBeenCalledWith(STREAMS_UNIT_DRAFT_UI_EVENT, {
      unit_id: 'default',
      unit: draftUnit,
      summary: 'Stores the OTLP logs in a new index.',
      needs_setup: [],
    });
    expect(attachments.update).toHaveBeenCalledWith('streams-unit-default', {
      data: mapShows({ unit: draftUnit, has_unsaved_changes: true }),
    });
  });

  it('starts from the unit on the Map, not from the saved one', async () => {
    const stagedUnit: UnitConfiguration = {
      ...savedUnit,
      sources: [
        ...savedUnit.sources,
        { id: 'bulk-in', type: 'elasticsearch_bulk', supported_telemetry: ['logs'] },
      ],
    };
    const { run, prompt } = setup({
      attachment: mapShows({ unit: stagedUnit, has_unsaved_changes: true }),
      turns: [modelTurn({ ...draftUnit, sources: stagedUnit.sources })],
    });

    onlyResult(await run());

    expect(prompt.mock.calls[0][0].input.current_unit_yaml).toContain('bulk-in');
  });

  it('checks the draft without probing a remote cluster, with a placeholder for a secret that is not saved yet', async () => {
    const remote: UnitConfiguration['destinations'][number] = {
      id: 'remote',
      type: 'remote_elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'endpoint', value: 'https://remote.example:443' },
        { name: 'api_key', value: { credential: 'remote-api-key' } },
      ],
    };
    const remoteUnit: UnitConfiguration = {
      ...draftUnit,
      destinations: [remote],
      pipelines: [
        {
          id: 'checkout-logs',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'destinations', value: ['remote'] },
          ],
        },
      ],
    };
    // The user added the remote destination on the Map and has not saved it.
    const { run } = setup({
      attachment: mapShows({
        unit: { ...savedUnit, destinations: [remote] },
        has_unsaved_changes: true,
      }),
      turns: [modelTurn(remoteUnit)],
    });

    const { data } = onlyResult(await run());

    expect(data).toMatchObject({ status: 'proposal_not_applied', needs_setup: [] });
    const { StreamsUnitService } = jest.requireMock('../../lib/saved_objects/streams_unit_service');
    for (const [options] of StreamsUnitService.mock.calls) {
      expect(options).not.toHaveProperty('probeRemoteDestination');
      expect(options).not.toHaveProperty('publishUnit');
      expect(options).not.toHaveProperty('mintDestinationApiKey');
    }
    expect(mockValidateUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        unitId: 'default',
        unit: remoteUnit,
        secrets: { 'remote-api-key': expect.any(String) },
      })
    );
  });

  it('feeds a refusal of the unit back to the model', async () => {
    mockValidateUpsert
      .mockRejectedValueOnce(new StatusError('Index name [logs-a-b-c] is not valid.', 400))
      .mockResolvedValueOnce({ valid: true, diagnostics: [] });
    const { run, prompt, events } = setup({
      attachment: mapShows(),
      turns: [modelTurn(draftUnit), modelTurn(draftUnit)],
    });

    const { data } = onlyResult(await run());

    expect(data).toMatchObject({
      status: 'proposal_not_applied',
      attempts: 2,
      retried_for: ['[rejected] Index name [logs-a-b-c] is not valid.'],
    });
    expect(JSON.stringify(prompt.mock.calls[1][0].prevMessages)).toContain(
      'Index name [logs-a-b-c] is not valid.'
    );
    expect(events.sendUiEvent).toHaveBeenCalledTimes(1);
    // The chat shows each step, so the second draft does not look like a hang.
    expect(events.reportProgress.mock.calls.map(([message]) => message)).toEqual([
      'Drafting the pipeline',
      'Checking the draft',
      'Fixing the draft: Index name [logs-a-b-c] is not valid.',
      'Checking the draft again (attempt 2)',
    ]);
  });

  describe('progress lines', () => {
    const problem: StreamsUnit.Diagnostic = {
      severity: 'error',
      code: 'unused_processor',
      message:
        'No pipeline and no route runs the processors "drop-debug". List each in a pipeline, or remove it.',
    };

    it('says what is wrong and leaves out how the model should fix it', () => {
      expect(describeProgress({ step: 'fixing', attempt: 2, problem, problemCount: 1 })).toBe(
        'Fixing the draft: No pipeline and no route runs the processors "drop-debug".'
      );
    });

    it('counts the other problems of the same draft', () => {
      expect(describeProgress({ step: 'fixing', attempt: 3, problem, problemCount: 3 })).toBe(
        'Fixing the draft: No pipeline and no route runs the processors "drop-debug". (and 2 more)'
      );
    });

    it('cuts a problem that is one long sentence', () => {
      const line = describeProgress({
        step: 'fixing',
        attempt: 2,
        problem: { ...problem, message: 'x'.repeat(500) },
        problemCount: 1,
      });

      expect(line).toHaveLength('Fixing the draft: '.length + 140);
      expect(line.endsWith('…')).toBe(true);
    });
  });

  describe('when the config distributor cannot be reached', () => {
    const unreachable = new StatusError('Failed to reach streams-config-distributor.', 502);

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('asks again before giving up, without another draft from the model', async () => {
      mockValidateUpsert
        .mockRejectedValueOnce(unreachable)
        .mockResolvedValueOnce({ valid: true, diagnostics: [] });
      const { run, prompt } = setup({ attachment: mapShows() });

      const pending = run();
      await jest.advanceTimersByTimeAsync(5000);
      const { data } = onlyResult(await pending);

      expect(data).toMatchObject({ status: 'proposal_not_applied', attempts: 1 });
      expect(data).not.toHaveProperty('retried_for');
      expect(mockValidateUpsert).toHaveBeenCalledTimes(2);
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it('fails when it stays unreachable', async () => {
      mockValidateUpsert.mockRejectedValue(unreachable);
      const { run, events } = setup({ attachment: mapShows() });

      const pending = run();
      await jest.advanceTimersByTimeAsync(5000);
      const { type, data } = onlyResult(await pending);

      expect(type).toBe(ToolResultType.error);
      expect(data.message).toContain('Failed to reach streams-config-distributor');
      expect(mockValidateUpsert).toHaveBeenCalledTimes(3);
      expect(events.sendUiEvent).not.toHaveBeenCalled();
    });
  });

  it('returns the diagnostics and stages nothing when no draft is valid', async () => {
    mockValidateUpsert.mockResolvedValue({
      valid: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'E020_INVALID_OTTL',
          message: 'unable to infer context',
          path: '/processors/0/config/0',
        },
      ],
    });
    const { run, events, attachments } = setup({
      attachment: mapShows(),
      turns: Array.from({ length: 4 }, () => modelTurn(draftUnit)),
    });

    const { type, data } = onlyResult(await run());

    expect(type).toBe(ToolResultType.error);
    expect(data).toMatchObject({
      unit_id: 'default',
      attempts: 4,
      diagnostics: [
        {
          code: 'E020_INVALID_OTTL',
          message: 'unable to infer context',
          path: '/processors/0/config/0',
        },
      ],
    });
    expect(events.sendUiEvent).not.toHaveBeenCalled();
    expect(attachments.update).not.toHaveBeenCalled();
  });

  it('reports a component left out of the draft because it needs a secret', async () => {
    const leftOut = [{ type: 'remote_elasticsearch', name: 'Archive cluster' }];
    const needsSetup = [{ component_type: 'remote_elasticsearch', name: 'Archive cluster' }];
    const { run, events } = setup({
      attachment: mapShows(),
      turns: [modelTurn(draftUnit, 'Added the index.', leftOut)],
    });

    const { data } = onlyResult(await run());

    expect(data).toMatchObject({ status: 'proposal_not_applied', needs_setup: needsSetup });
    expect(events.sendUiEvent).toHaveBeenCalledWith(
      STREAMS_UNIT_DRAFT_UI_EVENT,
      expect.objectContaining({ needs_setup: needsSetup })
    );
  });

  it('stages nothing when everything asked for needs a secret', async () => {
    const { run, events } = setup({
      attachment: mapShows(),
      turns: [
        modelTurn(savedUnit, 'Nothing to draft.', [
          { type: 'remote_elasticsearch', name: 'Archive cluster' },
        ]),
      ],
    });

    const { data } = onlyResult(await run());

    expect(data).toMatchObject({
      status: 'no_changes',
      needs_setup: [{ component_type: 'remote_elasticsearch', name: 'Archive cluster' }],
    });
    expect(data.note).toContain('needs_setup');
    expect(events.sendUiEvent).not.toHaveBeenCalled();
  });

  it('stages nothing when the draft changes nothing', async () => {
    const { run, events } = setup({ attachment: mapShows(), turns: [modelTurn(savedUnit)] });

    const { type, data } = onlyResult(await run());

    expect(type).toBe(ToolResultType.other);
    expect(data).toMatchObject({ status: 'no_changes' });
    expect(events.sendUiEvent).not.toHaveBeenCalled();
  });

  it('returns the draft as YAML when no Map is connected to the conversation', async () => {
    const { run, events } = setup();

    const { data } = onlyResult(await run());

    expect(data).toMatchObject({ status: 'proposal_not_applied', staged_on_map: false });
    expect(YAML.parse(data.unit_yaml as string)).toMatchObject({
      destinations: [{ id: 'es-checkout' }],
    });
    expect(events.sendUiEvent).not.toHaveBeenCalled();
  });

  it('ignores the Map of another unit', async () => {
    const { run, events } = setup({ attachment: mapShows({ unit_id: 'other' }) });

    const { data } = onlyResult(await run());

    expect(data).toMatchObject({ staged_on_map: false });
    expect(events.sendUiEvent).not.toHaveBeenCalled();
  });

  it('designs nothing for a user who cannot change the Map', async () => {
    const { run, prompt, checkPrivileges } = setup({ hasPrivilege: false });

    const { type, data } = onlyResult(await run());

    expect(type).toBe(ToolResultType.error);
    expect(data.message).toContain('does not have the privilege to change it');
    expect(checkPrivileges).toHaveBeenCalledWith('default', {
      kibana: ['api:manage_streams_v2'],
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(mockGetUnitOrEmpty).not.toHaveBeenCalled();
  });

  it('designs nothing when the Map is read-only for the user', async () => {
    const { run, prompt } = setup({ attachment: mapShows({ can_edit: false }) });

    const { type } = onlyResult(await run());

    expect(type).toBe(ToolResultType.error);
    expect(prompt).not.toHaveBeenCalled();
  });

  it('designs nothing when the Streams Map is switched off', async () => {
    const { run, prompt } = setup({ canvasEnabled: false });

    const { type, data } = onlyResult(await run());

    expect(type).toBe(ToolResultType.error);
    expect(data.message).toContain('not enabled');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('reports a failure of the validation service without retrying', async () => {
    mockValidateUpsert.mockRejectedValue(new Error('distributor unreachable'));
    const { run, prompt, events } = setup({ attachment: mapShows() });

    const { type, data } = onlyResult(await run());

    expect(type).toBe(ToolResultType.error);
    expect(data.message).toContain('distributor unreachable');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(events.sendUiEvent).not.toHaveBeenCalled();
  });
});
