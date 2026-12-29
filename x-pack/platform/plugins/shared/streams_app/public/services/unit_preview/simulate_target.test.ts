/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { UnitPreviewRecord } from '@kbn/streams-plugin/common';
import { unitPreviewSimulateRequestSchema } from '@kbn/streams-plugin/common/unit_preview';
import { cloneDeep } from 'lodash';
import type { ProcessingNodeRef } from '../unit_graph';
import type { RouteRule, UnitPipeline } from '../unit_pipeline';
import { usedComponentIds } from '../unit_pipeline';
import { LOG_RECORDS } from '../unit_preview_client/fixture_otlp_records';
import { toDraftProcessor, type DraftProcessor } from '../unit_processing';
import type { Unit } from '../unit_repository';
import {
  EDITOR_DRAFT_KEY,
  isSameSimulateRequest,
  mergeEditorDraft,
  toSimulateRecords,
  toSimulateRequest,
  toSimulateRequestBody,
  toSimulateTarget,
  toStepIndex,
  toStepOfKey,
  type KeyedProcessor,
  type SimulateInput,
} from './simulate_target';

const unconnected: RouteRule = { when: 'attributes["team"] == "shop"', destinations: [] };
const errors: RouteRule = {
  when: 'severity_number >= 17',
  destinations: ['es'],
  processors: ['redact'],
};

const unitWith = (config: UnitPipeline['config']): Unit => ({
  unit: {
    sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs', 'traces'] }],
    destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs', 'traces'] }],
    processors: [
      { id: 'parse', type: 'add_fields', supported_telemetry: ['logs', 'traces'] },
      { id: 'redact', type: 'add_fields', supported_telemetry: ['logs'] },
    ],
    pipelines: [{ id: 'main', supported_telemetry: ['logs', 'traces'], config }],
  },
  ui_metadata: {},
});

const UNIT = unitWith([
  { name: 'sources', value: ['src'] },
  { name: 'processors', value: ['parse'] },
  { name: 'routes', value: [unconnected, errors] },
]);

const PIPELINE_SLOT: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'main' };
const ROUTE_SLOT: ProcessingNodeRef = { kind: 'route', pipelineId: 'main', routeIndex: 1 };

const parse = toDraftProcessor(UNIT.unit.processors![0]);
const created: DraftProcessor = {
  type: 'add_fields',
  supported_telemetry: ['logs'],
  config: [{ name: 'fields', value: [{ name: 'tier', value: 'prod' }] }],
};

const keyed = (...processors: DraftProcessor[]): KeyedProcessor[] =>
  processors.map((processor, index) => ({ key: `step-${index}`, processor }));

describe('mergeEditorDraft', () => {
  const list = keyed(parse, created);

  it('puts the draft in the place of the processor that is edited, under its id', () => {
    const draft: DraftProcessor = { ...created, description: 'edited' };

    const merged = mergeEditorDraft(list, {
      editingKey: 'step-0',
      createPosition: 'end',
      draft,
    });

    expect(merged).toEqual([
      { key: 'step-0', processor: { ...draft, id: 'parse' } },
      { key: 'step-1', processor: created },
    ]);
  });

  it.each([
    ['end', ['step-0', 'step-1', EDITOR_DRAFT_KEY]],
    ['start', [EDITOR_DRAFT_KEY, 'step-0', 'step-1']],
  ] as const)('adds a processor that is created at the %s', (createPosition, keys) => {
    const merged = mergeEditorDraft(list, { createPosition, draft: created });

    expect(merged.map(({ key }) => key)).toEqual(keys);
    expect(merged.find(({ key }) => key === EDITOR_DRAFT_KEY)?.processor).toBe(created);
  });

  it('leaves the list as it was, so that cancelling brings it back', () => {
    const before = cloneDeep(list);

    mergeEditorDraft(list, { editingKey: 'step-1', createPosition: 'end', draft: parse });

    expect(list).toEqual(before);
  });
});

describe('toSimulateTarget', () => {
  it('has nothing to simulate without processors', () => {
    expect(toSimulateTarget(UNIT, PIPELINE_SLOT, [])).toBeUndefined();
  });

  it('writes the processors into the node of the unit as save sends it', () => {
    const target = toSimulateTarget(UNIT, PIPELINE_SLOT, [parse, created]);

    expect(target?.node).toEqual({ pipeline: 'main' });
    expect(target?.processorIds).toEqual(['parse', 'add-fields-1']);
    expect(target?.stepIds).toEqual(['parse', 'add-fields-1']);
    expect(target?.unit.unit.processors).toContainEqual({ id: 'add-fields-1', ...created });
    expect(target?.unit.unit.pipelines[0].config).toContainEqual({
      name: 'processors',
      value: ['parse', 'add-fields-1'],
    });
    // The route without a destination is not sent.
    expect(target?.unit.unit.pipelines[0].config).toContainEqual({
      name: 'routes',
      value: [errors],
    });
    // The staged unit is left as it was.
    expect(UNIT.unit.processors).toHaveLength(2);
  });

  it('does not give a new processor an id that is reserved', () => {
    const target = toSimulateTarget(UNIT, PIPELINE_SLOT, [created], new Set(['add-fields-1']));

    expect(target?.processorIds).toEqual(['add-fields-2']);
  });

  it('addresses a route by its position in the unit as sent', () => {
    const target = toSimulateTarget(UNIT, ROUTE_SLOT, [created]);

    expect(target?.node).toEqual({ pipeline: 'main', route: 0 });
    expect(target?.stepIds).toEqual(['add-fields-1']);
  });

  it('has nothing to simulate for a node that is not in the unit as sent', () => {
    expect(
      toSimulateTarget(UNIT, { kind: 'route', pipelineId: 'main', routeIndex: 0 }, [created])
    ).toBeUndefined();
    expect(
      toSimulateTarget(UNIT, { kind: 'pipeline', pipelineId: 'gone' }, [created])
    ).toBeUndefined();
  });

  it('simulates the processors of a node that cannot be edited as the unit has them', () => {
    const scoped = unitWith([
      { name: 'sources', value: ['src'] },
      { name: 'processors', value: ['parse'], telemetry: ['logs'] },
      { name: 'processors', value: ['redact'], telemetry: ['traces'] },
      { name: 'destinations', value: ['es'] },
    ]);
    const processors = scoped.unit.processors!.map(toDraftProcessor);

    const target = toSimulateTarget(scoped, PIPELINE_SLOT, processors);

    expect(target?.unit.unit.pipelines[0].config).toEqual(scoped.unit.pipelines[0].config);
    expect(target?.processorIds).toEqual(['parse', 'redact']);
    expect(target?.stepIds).toEqual(['parse', 'redact']);
  });
});

describe('toStepIndex', () => {
  it('is the position of the processor when every processor is a step', () => {
    expect(toStepIndex({ processorIds: ['a', 'b'], stepIds: ['a', 'b'] }, 1)).toBe(1);
  });

  it('follows the id when the unit as sent runs fewer processors', () => {
    expect(toStepIndex({ processorIds: ['a', 'b', 'c'], stepIds: ['a', 'c'] }, 2)).toBe(1);
    expect(toStepIndex({ processorIds: ['a', 'b', 'c'], stepIds: ['a', 'c'] }, 1)).toBeUndefined();
    expect(toStepIndex({ processorIds: ['a'], stepIds: ['a'] }, 3)).toBeUndefined();
  });
});

describe('toSimulateRecords', () => {
  const nested = (depth: number): UnitPreviewRecord => {
    let value: Record<string, unknown> = {};
    for (let level = 0; level < depth; level++) {
      value = { nested: value };
    }
    return { id: `deep-${depth}`, otlp: value };
  };

  it('returns the sampled records themselves when the route takes them all', () => {
    const sampled = LOG_RECORDS.slice(0, 3);

    expect(toSimulateRecords(sampled)).toEqual({ records: sampled, leftOut: 0 });
    expect(toSimulateRecords(sampled).records).toBe(sampled);
  });

  it('leaves out a record that nests deeper than the route allows, and no other', () => {
    // The record and its `otlp` are two levels, so this one is 512 deep and the next 513.
    const allowed = nested(510);
    const tooDeep = nested(511);
    const sampled = [LOG_RECORDS[0], tooDeep, allowed];

    const { records, leftOut } = toSimulateRecords(sampled);

    expect(leftOut).toBe(1);
    expect(records).toEqual([LOG_RECORDS[0], allowed]);
    expect(records[0]).toBe(LOG_RECORDS[0]);
    expect(
      unitPreviewSimulateRequestSchema.safeParse({
        unit: UNIT.unit,
        node: { pipeline: 'main' },
        signal: 'logs',
        records,
      }).success
    ).toBe(true);
    expect(
      unitPreviewSimulateRequestSchema.safeParse({
        unit: UNIT.unit,
        node: { pipeline: 'main' },
        signal: 'logs',
        records: sampled,
      }).success
    ).toBe(false);
  });
});

describe('toSimulateRequest', () => {
  const sampled = LOG_RECORDS.slice(0, 5);
  const input: SimulateInput = {
    unit: UNIT,
    slot: PIPELINE_SLOT,
    reservedIds: usedComponentIds(UNIT),
    signal: 'logs',
    sampled,
    processors: keyed(parse, created),
  };

  it('has nothing to ask for without processors, records or a node that is sent', () => {
    expect(toSimulateRequest({ ...input, processors: [] })).toBeUndefined();
    expect(toSimulateRequest({ ...input, sampled: [] })).toBeUndefined();
    expect(
      toSimulateRequest({ ...input, slot: { kind: 'route', pipelineId: 'main', routeIndex: 0 } })
    ).toBeUndefined();
  });

  it('sends the draft with the processors, the node, the signal and the records as they came', () => {
    const request = toSimulateRequest(input);
    const body = request ? toSimulateRequestBody(request) : undefined;

    expect(request?.keys).toEqual(['step-0', 'step-1']);
    expect(request?.leftOut).toBe(0);
    expect(body).toEqual({
      unit: request?.target.unit.unit,
      node: { pipeline: 'main' },
      signal: 'logs',
      records: sampled,
    });
    expect(body?.records).toBe(sampled);
    expect(body).not.toHaveProperty('output_at');
    expect(unitPreviewSimulateRequestSchema.safeParse(body).success).toBe(true);
  });

  it('asks for the output of the processor with the key that is selected', () => {
    const request = toSimulateRequest({ ...input, outputAtKey: 'step-0' });

    expect(request?.outputAtStep).toBe(0);
    expect(request ? toSimulateRequestBody(request).output_at : undefined).toEqual({ step: 0 });
    expect(request ? toStepOfKey(request, 'step-1') : undefined).toBe(1);
    expect(request ? toStepOfKey(request, 'gone') : undefined).toBeUndefined();
  });

  it('asks for no step when the last processor is selected, which is what the service returns', () => {
    const lastKey = input.processors[input.processors.length - 1].key;
    const request = toSimulateRequest({ ...input, outputAtKey: lastKey });

    expect(input.processors.length).toBeGreaterThan(1);
    expect(request).not.toHaveProperty('outputAtStep');
    expect(request ? toSimulateRequestBody(request) : undefined).not.toHaveProperty('output_at');
  });

  it('asks for the output of the last step when the selected key is not in the list', () => {
    expect(toSimulateRequest({ ...input, outputAtKey: 'gone' })).not.toHaveProperty('outputAtStep');
  });

  describe('isSameSimulateRequest', () => {
    const request = toSimulateRequest(input)!;

    it('is true for the same content in new objects, whatever the keys', () => {
      const again = toSimulateRequest({
        ...input,
        unit: cloneDeep(UNIT),
        processors: [
          { key: 'a', processor: cloneDeep(parse) },
          { key: EDITOR_DRAFT_KEY, processor: cloneDeep(created) },
        ],
      })!;

      expect(again).not.toBe(request);
      expect(isSameSimulateRequest(request, again)).toBe(true);
    });

    it('is true for the list after the draft of the editor is committed', () => {
      const edited: DraftProcessor = { ...parse, description: 'edited' };
      const whileEditing = toSimulateRequest({
        ...input,
        processors: mergeEditorDraft(keyed(parse, created), {
          editingKey: 'step-0',
          createPosition: 'end',
          draft: edited,
        }),
      })!;
      const committed = toSimulateRequest({ ...input, processors: keyed(edited, created) })!;

      expect(isSameSimulateRequest(whileEditing, committed)).toBe(true);
      expect(isSameSimulateRequest(whileEditing, request)).toBe(false);
    });

    it.each([
      ['another processor', { processors: keyed(parse) }],
      ['another order', { processors: keyed(created, parse) }],
      ['another signal', { signal: 'traces' as const }],
      ['another selected step', { outputAtKey: 'step-0' }],
      ['other records', { sampled: [...sampled] }],
      ['another node', { slot: ROUTE_SLOT }],
    ])('is false for %s', (_name, change) => {
      const other = toSimulateRequest({ ...input, ...change })!;

      expect(isSameSimulateRequest(request, other)).toBe(false);
    });
  });
});
