/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import { MessageRole } from '@kbn/inference-common';
import type { BoundInferenceClient } from '@kbn/inference-common';
import type { ComponentCatalogue, StreamsUnit } from '@kbn/streams-schema';
import { designUnit, UnitDesignError } from './design_unit';
import type { DesignUnitProgress, UnitDraftVerdict } from './design_unit';
import { COMMIT_UNIT_TOOL } from './design_unit_prompt';

type UnitConfiguration = StreamsUnit.Configuration;

const catalogue: ComponentCatalogue = {
  schema_version: 'v1',
  component_revision: 'test',
  components: [],
  metadata: { schema_version: 'v1', enum_sets: {}, path_sets: {} },
  definitions: [
    {
      kind: 'source',
      type: 'otlp',
      schema_version: 'v1',
      display_name: 'OTLP',
      supported_telemetry: ['logs', 'metrics', 'traces'],
      telemetry_selection: 'configurable',
      fields: [],
    },
  ],
};

const currentUnit: UnitConfiguration = {
  sources: [{ id: 'otlp-in', name: 'OTLP', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [],
  pipelines: [],
};

const draftUnit: UnitConfiguration = {
  sources: currentUnit.sources,
  destinations: [
    {
      id: 'es-checkout',
      name: 'Checkout logs',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'index', telemetry: ['logs'], value: 'logs-checkout.otel-default' },
        { name: 'api_key', value: { credential: 'es-checkout-api-key' } },
      ],
    },
  ],
  pipelines: [
    {
      id: 'checkout-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'destinations', value: ['es-checkout'] },
      ],
    },
  ],
};

const commitCall = (
  unitYaml: string,
  summary = 'Added a destination.',
  toolCallId = 'call-1',
  leftOut?: Array<{ type?: string; name?: string }>
) => ({
  toolCallId,
  function: {
    name: COMMIT_UNIT_TOOL,
    arguments: { unit_yaml: unitYaml, summary, ...(leftOut ? { left_out: leftOut } : {}) },
  },
});

const modelTurn = (...toolCalls: Array<ReturnType<typeof commitCall>>) => ({
  content: '',
  toolCalls,
  tokens: { prompt: 1, completion: 1, total: 2 },
});

const VALID: UnitDraftVerdict = { valid: true, diagnostics: [] };

const setup = ({
  turns,
  verdicts = [VALID],
}: {
  turns: Array<ReturnType<typeof modelTurn> | { content: string; toolCalls: [] }>;
  verdicts?: Array<UnitDraftVerdict | Error>;
}) => {
  const prompt = jest.fn();
  // The engine appends to one history array, so keep what each call saw.
  const histories: unknown[][] = [];
  for (const turn of turns) {
    prompt.mockImplementationOnce(async ({ prevMessages }: { prevMessages: unknown[] }) => {
      histories.push([...prevMessages]);
      return turn;
    });
  }
  const validate = jest.fn();
  for (const verdict of verdicts) {
    if (verdict instanceof Error) {
      validate.mockRejectedValueOnce(verdict);
    } else {
      validate.mockResolvedValueOnce(verdict);
    }
  }
  const inferenceClient = { prompt } as unknown as BoundInferenceClient;
  const run = (
    overrides: {
      maxAttempts?: number;
      current?: UnitConfiguration;
      onProgress?: (progress: DesignUnitProgress) => void;
    } = {}
  ) =>
    designUnit({
      instruction: 'Send the OTLP logs to a new index for checkout',
      currentUnit: overrides.current ?? currentUnit,
      catalogue,
      inferenceClient,
      validate,
      maxAttempts: overrides.maxAttempts,
      onProgress: overrides.onProgress,
    });
  return { prompt, validate, histories, run };
};

describe('designUnit', () => {
  it('returns the unit the model submits when it is valid on the first try', async () => {
    const { prompt, validate, run } = setup({
      turns: [modelTurn(commitCall(YAML.stringify(draftUnit), '  Added Checkout logs.  '))],
    });

    const result = await run();

    expect(result).toEqual({
      unit: draftUnit,
      summary: 'Added Checkout logs.',
      needsSetup: [],
      diagnostics: [],
      attempts: 1,
      rejections: [],
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledWith({ unit: draftUnit, signal: undefined });
    const { input } = prompt.mock.calls[0][0];
    expect(input.instruction).toBe('Send the OTLP logs to a new index for checkout');
    expect(YAML.parse(input.current_unit_yaml)).toEqual(currentUnit);
    expect(input.catalogue).toContain('type: otlp (OTLP)');
  });

  it('keeps the warnings of an accepted unit', async () => {
    const warning: StreamsUnit.Diagnostic = {
      severity: 'warning',
      code: 'W001',
      message: 'source is not used',
    };
    const { run } = setup({
      turns: [modelTurn(commitCall(YAML.stringify(draftUnit)))],
      verdicts: [{ valid: true, diagnostics: [warning] }],
    });

    await expect(run()).resolves.toMatchObject({ diagnostics: [warning], attempts: 1 });
  });

  it('sends the diagnostics of a rejected unit back to the model and accepts the fixed one', async () => {
    const brokenUnit: UnitConfiguration = {
      ...draftUnit,
      pipelines: [
        {
          ...draftUnit.pipelines[0],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'destinations', value: ['es-missing'] },
          ],
        },
      ],
    };
    const { histories, validate, run } = setup({
      turns: [
        modelTurn(commitCall(YAML.stringify(brokenUnit), 'First try.', 'call-1')),
        modelTurn(commitCall(YAML.stringify(draftUnit), 'Second try.', 'call-2')),
      ],
      verdicts: [
        {
          valid: false,
          diagnostics: [
            {
              severity: 'error',
              code: 'E002_UNDEFINED_REF',
              message: 'destination "es-missing" is not declared',
              path: '/pipelines/0/config/1/value/0',
            },
          ],
        },
        VALID,
      ],
    });

    const result = await run();

    expect(result).toMatchObject({ unit: draftUnit, summary: 'Second try.', attempts: 2 });
    expect(result.rejections).toHaveLength(1);
    expect(validate).toHaveBeenCalledTimes(2);
    expect(histories[0]).toEqual([]);
    expect(histories[1]).toEqual([
      expect.objectContaining({
        role: MessageRole.Assistant,
        toolCalls: [expect.objectContaining({ toolCallId: 'call-1' })],
      }),
      {
        role: MessageRole.Tool,
        name: COMMIT_UNIT_TOOL,
        toolCallId: 'call-1',
        response: {
          error: expect.stringContaining(
            '- [E002_UNDEFINED_REF] destination "es-missing" is not declared (at /pipelines/0/config/1/value/0)'
          ),
          attempts_left: 3,
        },
      },
    ]);
  });

  it('gives up with the last diagnostics when no attempt is valid', async () => {
    const diagnostic: StreamsUnit.Diagnostic = {
      severity: 'error',
      code: 'E020_INVALID_OTTL',
      message: 'route when: invalid OTTL',
    };
    const rejected: UnitDraftVerdict = { valid: false, diagnostics: [diagnostic] };
    const { prompt, run } = setup({
      turns: [
        modelTurn(commitCall(YAML.stringify(draftUnit), 'One.', 'call-1')),
        modelTurn(commitCall(YAML.stringify(draftUnit), 'Two.', 'call-2')),
      ],
      verdicts: [rejected, rejected],
    });

    const error = await run({ maxAttempts: 2 }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnitDesignError);
    expect(error).toMatchObject({
      message: 'No valid unit after 2 attempts.',
      diagnostics: [diagnostic],
      attempts: 2,
    });
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  describe('progress', () => {
    const diagnostic: StreamsUnit.Diagnostic = {
      severity: 'error',
      code: 'E020_INVALID_OTTL',
      message: 'route when: invalid OTTL',
    };

    it('reports the draft and its check as each starts', async () => {
      const { run } = setup({ turns: [modelTurn(commitCall(YAML.stringify(draftUnit)))] });
      const onProgress = jest.fn();

      await run({ onProgress });

      expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
        { step: 'drafting', attempt: 1 },
        { step: 'checking', attempt: 1 },
      ]);
    });

    it('reports what a retry is fixing', async () => {
      const { run } = setup({
        turns: [
          modelTurn(commitCall(YAML.stringify(draftUnit), 'One.', 'call-1')),
          modelTurn(commitCall(YAML.stringify(draftUnit), 'Two.', 'call-2')),
        ],
        verdicts: [
          { valid: false, diagnostics: [diagnostic, { ...diagnostic, code: 'E021' }] },
          VALID,
        ],
      });
      const onProgress = jest.fn();

      await run({ onProgress });

      expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
        { step: 'drafting', attempt: 1 },
        { step: 'checking', attempt: 1 },
        { step: 'fixing', attempt: 2, problem: diagnostic, problemCount: 2 },
        { step: 'checking', attempt: 2 },
      ]);
    });

    it('does not report a check for a turn without a unit', async () => {
      const { run } = setup({
        turns: [
          { content: 'Here is what I would do.', toolCalls: [] },
          modelTurn(commitCall(YAML.stringify(draftUnit))),
        ],
      });
      const onProgress = jest.fn();

      await run({ onProgress });

      expect(onProgress.mock.calls.map(([{ step, attempt }]) => `${step} ${attempt}`)).toEqual([
        'drafting 1',
        'fixing 2',
        'checking 2',
      ]);
    });
  });

  it('treats a valid verdict that carries errors as a rejection', async () => {
    const { run } = setup({
      turns: [modelTurn(commitCall(YAML.stringify(draftUnit)))],
      verdicts: [
        { valid: true, diagnostics: [{ severity: 'error', code: 'E001', message: 'broken' }] },
      ],
    });

    await expect(run({ maxAttempts: 1 })).rejects.toMatchObject({
      diagnostics: [{ severity: 'error', code: 'E001', message: 'broken' }],
    });
  });

  describe('malformed output', () => {
    it('asks again without validating when the YAML does not parse', async () => {
      const { histories, validate, run } = setup({
        turns: [
          modelTurn(commitCall('sources: [unclosed', 'One.', 'call-1')),
          modelTurn(commitCall(YAML.stringify(draftUnit), 'Two.', 'call-2')),
        ],
      });

      await expect(run()).resolves.toMatchObject({ attempts: 2, unit: draftUnit });
      expect(validate).toHaveBeenCalledTimes(1);
      expect(histories[1][1]).toMatchObject({
        role: MessageRole.Tool,
        response: { error: expect.stringContaining('[invalid_yaml] unit_yaml is not valid YAML') },
      });
    });

    it('names the path of what does not match the unit shape', async () => {
      const wrongShape = YAML.stringify({
        ...draftUnit,
        pipelines: [{ id: 'Checkout Logs', supported_telemetry: ['logs'], config: [] }],
      });
      const { histories, validate, run } = setup({
        turns: [
          modelTurn(commitCall(wrongShape, 'One.', 'call-1')),
          modelTurn(commitCall(YAML.stringify(draftUnit), 'Two.', 'call-2')),
        ],
      });

      await expect(run()).resolves.toMatchObject({ attempts: 2 });
      expect(validate).toHaveBeenCalledTimes(1);
      const { response } = histories[1][1] as { response: { error: string } };
      expect(response.error).toContain('[invalid_unit_shape]');
      expect(response.error).toContain('(at /pipelines/0/id)');
      expect(response.error).toContain('(at /pipelines/0/config)');
    });

    it('rejects ids that are used more than once', async () => {
      const duplicated: UnitConfiguration = {
        ...draftUnit,
        pipelines: [{ ...draftUnit.pipelines[0], id: 'es-checkout' }],
      };
      const { validate, run } = setup({
        turns: [modelTurn(commitCall(YAML.stringify(duplicated)))],
      });

      await expect(run({ maxAttempts: 1 })).rejects.toMatchObject({
        diagnostics: [{ code: 'duplicate_id', message: expect.stringContaining('es-checkout') }],
      });
      expect(validate).not.toHaveBeenCalled();
    });

    it('rejects arguments without a unit or a summary', async () => {
      const { validate, run } = setup({
        turns: [modelTurn(commitCall(YAML.stringify(draftUnit), '   '))],
      });

      await expect(run({ maxAttempts: 1 })).rejects.toMatchObject({
        diagnostics: [{ code: 'invalid_arguments' }],
      });
      expect(validate).not.toHaveBeenCalled();
    });

    it('asks for the tool call when the model answers in text', async () => {
      const { histories, run } = setup({
        turns: [
          { content: 'Here is what I would do.', toolCalls: [] },
          modelTurn(commitCall(YAML.stringify(draftUnit))),
        ],
      });

      await expect(run()).resolves.toMatchObject({ attempts: 2 });
      expect(histories[1]).toEqual([
        { role: MessageRole.Assistant, content: 'Here is what I would do.' },
        {
          role: MessageRole.User,
          content: `Call ${COMMIT_UNIT_TOOL} with the whole unit and a summary.`,
        },
      ]);
    });

    it('answers every call of a turn and reads only the first', async () => {
      const { histories, validate, run } = setup({
        turns: [
          modelTurn(
            commitCall('sources: [unclosed', 'One.', 'call-1'),
            commitCall(YAML.stringify(draftUnit), 'Extra.', 'call-2')
          ),
          modelTurn(commitCall(YAML.stringify(draftUnit), 'Two.', 'call-3')),
        ],
      });

      await expect(run()).resolves.toMatchObject({ summary: 'Two.', attempts: 2 });
      expect(validate).toHaveBeenCalledTimes(1);
      expect(histories[1].slice(1)).toEqual([
        expect.objectContaining({ role: MessageRole.Tool, toolCallId: 'call-1' }),
        expect.objectContaining({ role: MessageRole.Tool, toolCallId: 'call-2' }),
      ]);
    });
  });

  it('fails without another attempt when validation itself fails', async () => {
    const unavailable = new Error('config distributor is unavailable');
    const { prompt, run } = setup({
      turns: [modelTurn(commitCall(YAML.stringify(draftUnit)))],
      verdicts: [unavailable],
    });

    await expect(run()).rejects.toBe(unavailable);
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  describe('processors the Map can show', () => {
    const scoped: NonNullable<UnitConfiguration['processors']>[number] = {
      id: 'add-team',
      name: 'Add team',
      type: 'add_fields',
      supported_telemetry: ['logs', 'metrics'],
      config: [
        {
          name: 'fields',
          telemetry: ['logs'],
          value: [{ location: 'attributes', name: 'team', value: 'Logs', action: 'insert' }],
        },
      ],
    };
    const unscoped = {
      ...scoped,
      supported_telemetry: ['logs' as const],
      config: [{ name: 'fields', value: scoped.config?.[0].value }],
    };

    const running = (processor: typeof scoped): UnitConfiguration => ({
      ...draftUnit,
      processors: [processor],
      pipelines: [
        {
          ...draftUnit.pipelines[0],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            { name: 'processors', value: [processor.id] },
            { name: 'destinations', value: ['es-checkout'] },
          ],
        },
      ],
    });

    it('rejects a processor with a scoped config entry, without compiling the unit', async () => {
      const { histories, validate, run } = setup({
        turns: [
          modelTurn(commitCall(YAML.stringify(running(scoped)))),
          modelTurn(commitCall(YAML.stringify(running(unscoped)), 'Added.', 'call-2')),
        ],
      });

      await expect(run()).resolves.toMatchObject({ attempts: 2 });
      expect(validate).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(histories[1])).toContain('scoped_processor_entry');
    });

    it('keeps a scoped processor that is already on the Map as it is', async () => {
      const current: UnitConfiguration = { ...currentUnit, processors: [scoped] };
      const { validate, run } = setup({
        turns: [modelTurn(commitCall(YAML.stringify(running(scoped))))],
      });

      await expect(run({ current })).resolves.toMatchObject({ attempts: 1 });
      expect(validate).toHaveBeenCalledTimes(1);
    });
  });

  it('reports what it can tell without compiling in one rejection', async () => {
    const remote: UnitConfiguration['destinations'][number] = {
      id: 'remote-archive',
      type: 'remote_elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'endpoint', value: 'https://archive.es.example.cloud' },
        { name: 'api_key', value: { credential: 'remote-archive-api-key' } },
      ],
    };
    const unusedProcessor = { id: 'noop', type: 'filter', supported_telemetry: ['logs' as const] };
    const { histories, validate, run } = setup({
      turns: [
        modelTurn(
          commitCall(
            YAML.stringify({
              ...draftUnit,
              processors: [unusedProcessor],
              destinations: [...draftUnit.destinations, remote],
            })
          )
        ),
        modelTurn(commitCall(YAML.stringify(draftUnit), 'Added.', 'call-2')),
      ],
    });

    await expect(run()).resolves.toMatchObject({ attempts: 2 });
    expect(validate).toHaveBeenCalledTimes(1);
    const rejection = JSON.stringify(histories[1]);
    expect(rejection).toContain('needs_user_secret');
    expect(rejection).toContain('unused_processor');
  });

  it('passes on what the user should hear about a valid draft', async () => {
    const dropping: UnitConfiguration = {
      ...draftUnit,
      pipelines: [
        {
          ...draftUnit.pipelines[0],
          config: [
            { name: 'sources', value: ['otlp-in'] },
            {
              name: 'routes',
              value: [{ when: 'log.severity_number >= 17', destinations: ['es-checkout'] }],
            },
          ],
        },
      ],
    };
    const { run } = setup({ turns: [modelTurn(commitCall(YAML.stringify(dropping)))] });

    const { diagnostics } = await run();

    expect(diagnostics).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'records_dropped' }),
    ]);
  });

  describe('components that need a secret of the user', () => {
    const remoteArchive: UnitConfiguration['destinations'][number] = {
      id: 'remote-archive',
      name: 'Archive cluster',
      type: 'remote_elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'endpoint', value: 'https://archive.es.example.cloud' },
        { name: 'api_key', value: { credential: 'remote-archive-api-key' } },
      ],
    };
    const withRemote: UnitConfiguration = {
      ...draftUnit,
      destinations: [...draftUnit.destinations, remoteArchive],
    };
    const leftOut = [{ type: 'remote_elasticsearch', name: 'Archive cluster' }];

    it('reports what the model left out', async () => {
      const { run } = setup({
        turns: [modelTurn(commitCall(YAML.stringify(draftUnit), 'Added.', 'call-1', leftOut))],
      });

      await expect(run()).resolves.toMatchObject({
        unit: draftUnit,
        needsSetup: [{ component_type: 'remote_elasticsearch', name: 'Archive cluster' }],
        attempts: 1,
      });
    });

    it('rejects a unit that adds one, without compiling it', async () => {
      const { histories, validate, run } = setup({
        turns: [
          modelTurn(commitCall(YAML.stringify(withRemote))),
          modelTurn(commitCall(YAML.stringify(draftUnit), 'Added.', 'call-2', leftOut)),
        ],
      });

      const result = await run();

      expect(result).toMatchObject({
        unit: draftUnit,
        needsSetup: [{ component_type: 'remote_elasticsearch', name: 'Archive cluster' }],
        attempts: 2,
      });
      expect(validate).toHaveBeenCalledTimes(1);
      expect(validate).toHaveBeenCalledWith({ unit: draftUnit, signal: undefined });
      const rejection = JSON.stringify(histories[1]);
      expect(rejection).toContain('needs_user_secret');
      expect(rejection).toContain('Remove \\"remote-archive\\"');
    });

    it('accepts one the user already put on the Map', async () => {
      const current: UnitConfiguration = { ...currentUnit, destinations: [remoteArchive] };
      const { validate, run } = setup({
        turns: [modelTurn(commitCall(YAML.stringify(withRemote)))],
      });

      // What is on the Map keeps its place, and what the draft adds follows it.
      await expect(run({ current })).resolves.toMatchObject({
        unit: { ...withRemote, destinations: [remoteArchive, ...draftUnit.destinations] },
        needsSetup: [],
        attempts: 1,
      });
      expect(validate).toHaveBeenCalledTimes(1);
    });

    it('stages what the model left alone exactly as the Map holds it', async () => {
      const current: UnitConfiguration = { ...draftUnit, destinations: [remoteArchive] };
      const reordered: UnitConfiguration = {
        ...current,
        destinations: [{ ...remoteArchive, config: [...(remoteArchive.config ?? [])].reverse() }],
      };
      const { validate, run } = setup({
        turns: [modelTurn(commitCall(YAML.stringify(reordered)))],
      });

      const { unit } = await run({ current });

      expect(unit).toEqual(current);
      expect(validate).toHaveBeenCalledWith({ unit: current, signal: undefined });
    });

    it('rejects a new endpoint for one on the Map, whose key is bound to the old endpoint', async () => {
      const current: UnitConfiguration = { ...currentUnit, destinations: [remoteArchive] };
      const moved: UnitConfiguration = {
        ...current,
        destinations: [
          {
            ...remoteArchive,
            config: [
              { name: 'endpoint', value: 'https://other.es.example.cloud' },
              { name: 'api_key', value: { credential: 'remote-archive-api-key' } },
            ],
          },
        ],
      };
      const { histories, validate, run } = setup({
        turns: [
          modelTurn(commitCall(YAML.stringify(moved))),
          modelTurn(commitCall(YAML.stringify(current), 'Left as it is.', 'call-2')),
        ],
      });

      await expect(run({ current })).resolves.toMatchObject({ unit: current, attempts: 2 });
      expect(validate).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(histories[1])).toContain('Keep \\"remote-archive\\" exactly as it is');
    });

    it('rejects a list of left out components it cannot read', async () => {
      const { validate, run } = setup({
        turns: [
          modelTurn(
            commitCall(YAML.stringify(draftUnit), 'Added.', 'call-1', [
              { type: 'remote_elasticsearch' },
            ])
          ),
          modelTurn(commitCall(YAML.stringify(draftUnit), 'Added.', 'call-2')),
        ],
      });

      await expect(run()).resolves.toMatchObject({ needsSetup: [], attempts: 2 });
      expect(validate).toHaveBeenCalledTimes(1);
    });
  });
});
