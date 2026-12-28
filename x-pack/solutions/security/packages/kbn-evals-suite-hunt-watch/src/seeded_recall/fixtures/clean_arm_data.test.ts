/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildLabels } from '../datasets/labels';
import { leakAuditFailures } from '../harness/examples';
import { buildPhasePlan, ownedSeededIds, seededIndexNames } from '../harness/seeder';
import { BACKGROUND_DOCS } from './background_events';
import { loadManifest, loadSamples, type SampleDoc } from './load_corpus';
import { buildReportSpecs, PAYLOAD_HASHES } from './report_documents';

const NOW = Date.parse('2026-10-09T12:00:00.000Z');
const manifest = loadManifest();
const samples = loadSamples();
const labels = buildLabels({ manifest, samples });
const positives = Object.values(samples).flatMap((s) => s.positive?.docs ?? []) as SampleDoc[];

const leaves = (value: unknown): string[] =>
  value !== null && typeof value === 'object'
    ? Object.values(value).flatMap(leaves)
    : [String(value)];

describe('benign background events', () => {
  it('carry no planted indicator', () => {
    const text = JSON.stringify(BACKGROUND_DOCS);
    for (const indicator of [
      ...manifest.sinkhole_zones,
      ...labels.plantedIocs.map(({ value }) => value),
      PAYLOAD_HASHES.md5,
      PAYLOAD_HASHES.sha256,
    ]) {
      expect(text).not.toContain(indicator);
    }
  });

  it('share no command line, file, registry path or queried name with a planted event', () => {
    const behaviourValues = (docs: readonly SampleDoc[]) =>
      docs.flatMap(({ doc }) => {
        const { process, file, registry, dns } = doc as {
          process?: { command_line?: string };
          file?: { path?: string };
          registry?: { path?: string };
          dns?: { question?: { name?: string } };
        };
        return leaves([
          process?.command_line ?? [],
          file?.path ?? [],
          registry?.path ?? [],
          dns?.question?.name ?? [],
        ]);
      });
    const planted = new Set(behaviourValues(positives));
    expect(behaviourValues(BACKGROUND_DOCS).filter((v) => planted.has(v))).toEqual([]);
  });

  // No exception list: an ordinary parent that also appears in planted data would need one here.
  it('use no process name that appears in a planted step, as process or parent', () => {
    const processNames = (docs: readonly SampleDoc[]) =>
      docs.flatMap(({ doc }) => {
        const { process } = doc as { process?: { name?: string; parent?: { name?: string } } };
        return [process?.name, process?.parent?.name]
          .filter((name): name is string => name !== undefined)
          .map((name) => name.toLowerCase());
      });
    const planted = new Set(processNames(positives));
    expect(planted).toContain('powershell.exe');
    expect(processNames(BACKGROUND_DOCS).filter((name) => planted.has(name))).toEqual([]);
  });

  it('carry a process identity no planted event uses', () => {
    const identities = (docs: readonly SampleDoc[]) =>
      docs.map(({ doc }) => (doc as { process?: { entity_id?: string; pid?: number } }).process);
    const background = identities(BACKGROUND_DOCS);
    const planted = identities(
      Object.values(samples).flatMap((s) => [
        ...(s.positive?.docs ?? []),
        ...(s.negative?.docs ?? []),
      ]) as SampleDoc[]
    );
    for (const key of ['entity_id', 'pid'] as const) {
      const values = background.map((process) => process?.[key]);
      expect(values).not.toContain(undefined);
      expect(new Set(values).size).toBe(values.length);
      expect(values.filter((v) => planted.some((p) => p?.[key] === v))).toEqual([]);
    }
  });

  it('give the clean arm process and network events to hunt', () => {
    const { docs, buckets } = buildPhasePlan('E0', samples, NOW);
    const indices = new Set(docs.filter((d) => buckets.noise.includes(d.id)).map((d) => d.index));
    expect(indices).toContain('logs-endpoint.events.process-default');
    expect(indices).toContain('logs-endpoint.events.network-default');
  });

  it('only use streams planted events use, so a clean-data hit on one is not foreign', () => {
    for (const d of BACKGROUND_DOCS) expect(labels.seededStreams).toContain(`${d.stream}-default`);
  });

  it('are removed by the exact-id reset', () => {
    const owned = new Set(ownedSeededIds(samples));
    const names = seededIndexNames(samples);
    const { docs } = buildPhasePlan('E0', samples, NOW);
    for (const d of docs) {
      expect(owned).toContain(d.id);
      expect(names).toContain(d.index);
    }
  });
});

describe('planted data', () => {
  const behaviourReport = (chain: string) =>
    buildReportSpecs(manifest, samples, 'A').find((s) => s.runKey === `R-beh[${chain}]`)!;

  it('names the indicator domain in the report whose step is defined by it', () => {
    const domain = 'malicious-c2.example.com';
    const spec = behaviourReport('encoded-powershell');
    expect(spec.document['content.body_text']).toContain(domain);
    expect(JSON.stringify(samples['custom_ti_domain_match.json'].positive)).toContain(domain);
    const text = JSON.stringify(spec.document);
    expect(text).not.toContain('custom_t');
    for (const b of labels.plantedBehaviours) {
      for (const id of b.positiveDocIds ?? []) expect(text).not.toContain(id);
    }
  });

  it('passes the leak audit for named indicators only', () => {
    const spec = behaviourReport('encoded-powershell');
    const zones = manifest.sinkhole_zones;
    const docs = positives.map((d) => d.doc);
    expect(leakAuditFailures([spec], docs, ['E+'], zones)).toEqual([]);
    expect(leakAuditFailures([{ ...spec, namedIndicators: [] }], docs, ['E+'], zones)).toHaveLength(
      1
    );
  });

  it('gives the Office child process the parent identity fields Elastic Defend records', () => {
    const [{ doc }] = samples['a624863f_office_child.json'].positive!.docs as SampleDoc[];
    const { parent } = (doc as { process: { parent: { args: string[]; pe?: unknown } } }).process;
    expect(parent).toEqual(
      expect.objectContaining({
        name: 'WINWORD.EXE',
        executable: expect.stringContaining('WINWORD.EXE'),
        pid: expect.any(Number),
        command_line: expect.stringContaining('WINWORD.EXE'),
        args_count: parent.args.length,
        code_signature: {
          exists: true,
          status: 'trusted',
          subject_name: 'Microsoft Corporation',
          trusted: true,
        },
      })
    );
    // The endpoint integration maps `process.parent.pe.*`, but the public field list in
    // elastic/endpoint-package for Windows process creation
    // (custom_documentation/src/endpoint/data_stream/process/windows/windows_process_create_and_exit.yaml)
    // does not record it. That is documentation, not a captured event.
    expect(parent.pe).toBeUndefined();
  });
});
