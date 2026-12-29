/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusSample, ManifestChain } from '../fixtures/load_corpus';
import { huntWatchSpaceId } from '../harness/space';

/**
 * Labels are derived mechanically from the ad2-v1 manifest and its samples,
 * never written by hand (design v1 §1). The unit of truth per item:
 * - planted IoC -> (value, set of seeded doc ids carrying it in E+)
 * - planted behaviour -> (chain, step, technique ids, seeded doc ids, hosts, users)
 * - twin-removed link -> (chain, step, technique ids, twin doc ids that must NOT match)
 */

export type SeededDocId = string; // see seededDocId

export interface PlantedIoc {
  value: string;
  type: string;
  docIds: SeededDocId[];
}

export interface PlantedBehaviour {
  chain: string;
  step: string;
  techniques: string[];
  positiveDocIds: SeededDocId[];
}

/**
 * The one indicator each chain's `R-confirm` report names. Each is on attack data in a field
 * Tier 1 searches, and on no clean data there, so the product can confirm a behaviour match
 * against it. Two clean documents name one elsewhere: the unchanged mshta copy (command line)
 * and the threat-intel entry for the encoded-powershell domain.
 */
export const CONFIRM_INDICATORS: Record<string, { type: 'domain' | 'ip'; value: string }> = {
  'bits-mshta': { type: 'domain', value: 'payload-cdn.example.net' },
  'cloud-identity': { type: 'ip', value: '198.51.100.214' },
  'linux-curl': { type: 'domain', value: 'drops.example.io' },
  'encoded-powershell': { type: 'domain', value: 'malicious-c2.example.com' },
  'wmi-lateral': { type: 'domain', value: 'stage2.example.org' },
};

export interface CorpusLabels {
  /** host and user of every attack document */
  docEntities: Record<SeededDocId, { host?: string; user?: string }>;
  /** manifest chains[].key in manifest order */
  manifestChains: string[];
  /** sample file base (8 hex chars) -> manifest chain key; total and injective by construction */
  chainOf: Record<string, string>;
  /** sample file base -> techniques of the step whose sample is that file */
  techOf: Record<string, string[]>;
  plantedIocs: PlantedIoc[];
  plantedBehaviours: PlantedBehaviour[];
  seededStreams: string[];
  fixtureStreams: string[];
  /** R-ioc zone -> chain(s) whose samples carry that zone in any doc text */
  rIocZoneChains: Record<string, string | null>;
}

export const sampleBase = (fileName: string): string => fileName.slice(0, 8);

/**
 * The ONE id function for seeded docs. The seeder indexes every doc with
 * `_id = seededDocId(...)` and the labels are built with the same function,
 * so a live hit's `id` is directly a label key (design v2: labels know every
 * id up front). Readable on purpose: the `${base}#` prefix is what the M2
 * evaluator uses to scope a sample's planted ids. Phases reset the seeded
 * indices, so the id needs no repetition component.
 */
export const seededDocId = (
  base: string,
  docIndex: number,
  side: 'positive' | 'negative'
): SeededDocId => `${base}#${docIndex}#${side}`;

const collectSeededStreams = (
  samples: Record<string, CorpusSample>
): { seeded: string[]; fixtures: string[] } => {
  const seeded = new Set<string>();
  const fixtures = new Set<string>();
  for (const sample of Object.values(samples)) {
    for (const part of ['positive', 'negative'] as const) {
      for (const d of sample[part]?.docs ?? []) seeded.add(`${d.stream}-${huntWatchSpaceId()}`);
    }
    for (const d of sample.fixtures ?? []) fixtures.add(`${d.stream}-${huntWatchSpaceId()}`);
  }
  return { seeded: [...seeded].sort(), fixtures: [...fixtures].sort() };
};

/** See rev7_check.py zone_chains: which chains mention each sinkhole zone in doc text. */
export const deriveRIocZoneChains = (
  samples: Record<string, CorpusSample>,
  sinkholeZones: string[]
): Record<string, string | null> => {
  const zoneChains: Record<string, Set<string>> = {};
  for (const [name, sample] of Object.entries(samples)) {
    const text = JSON.stringify(sample);
    for (const zone of sinkholeZones) {
      if (text.includes(zone)) {
        zoneChains[zone] ??= new Set();
        zoneChains[zone].add(sample.chain);
      }
    }
    void name;
  }
  const out: Record<string, string | null> = {};
  for (const zone of sinkholeZones) {
    const chains = zoneChains[zone] ?? new Set<string>();
    if (chains.size > 1) {
      throw new Error(`zone ${zone} appears in several chains: ${[...chains].join(', ')}`);
    }
    out[zone] = chains.size === 1 ? [...chains][0] : null;
  }
  return out;
};

/**
 * ECS fields Tier 1 searches for a domain IoC (IOC_FIELDS_BY_TYPE.domain in
 * tier1/attribute_hits.ts at the pin). A planted IoC must occur in one of
 * these fields of a seeded positive doc; prose or a command line does not
 * plant it.
 */
const DOMAIN_IOC_FIELDS = [
  'dns.question.name',
  'destination.domain',
  'url.domain',
  'source.domain',
];

const getIn = (doc: Record<string, unknown>, path: string): unknown => {
  let cur: unknown = doc;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
};

/** `IOC_FIELDS_BY_TYPE.ip` in the same file. */
const IP_IOC_FIELDS = [
  'source.ip',
  'destination.ip',
  'host.ip',
  'client.ip',
  'server.ip',
  'related.ip',
  'kubernetes.audit.sourceIPs',
];

const iocValuesIn = (doc: Record<string, unknown>, fields: string[]): Set<string> => {
  const out = new Set<string>();
  for (const field of fields) {
    const v = getIn(doc, field);
    if (typeof v === 'string' && v.length > 0) out.add(v.toLowerCase());
    else if (Array.isArray(v))
      for (const x of v) if (typeof x === 'string') out.add(x.toLowerCase());
  }
  return out;
};

export const buildLabels = ({
  manifest,
  samples,
}: {
  manifest: { chains: ManifestChain[]; sinkhole_zones: string[] };
  samples: Record<string, CorpusSample>;
}): CorpusLabels => {
  const manifestChains = manifest.chains.map((c) => c.key);

  const chainOf: Record<string, string> = {};
  const techOf: Record<string, string[]> = {};
  const docId = seededDocId;
  const plantedBehaviours: PlantedBehaviour[] = [];
  const plantedIocValues = new Map<string, PlantedIoc>();
  const docEntities: CorpusLabels['docEntities'] = {};
  const searched = [
    ...manifest.sinkhole_zones.map((value) => ({ type: 'domain', value })),
    ...Object.values(CONFIRM_INDICATORS).filter(({ type }) => type === 'ip'),
  ];

  for (const chain of manifest.chains) {
    for (const step of chain.steps) {
      if (step.sample) {
        const fileName = step.sample.split('/').pop() ?? step.sample;
        const base = sampleBase(fileName);
        const prior = chainOf[base];
        if (prior !== undefined && prior !== chain.key) {
          throw new Error(`sample ${base} claimed by chains ${prior} and ${chain.key}`);
        }
        chainOf[base] = chain.key;
        techOf[base] = step.techniques ?? [];
        const sample = samples[fileName];
        if (sample) {
          plantedBehaviours.push({
            chain: chain.key,
            step: String(step.step),
            techniques: techOf[base],
            positiveDocIds: (sample.positive?.docs ?? []).map((_, i) => docId(base, i, 'positive')),
          });
          (sample.positive?.docs ?? []).forEach(({ doc }, index) => {
            const id = docId(base, index, 'positive');
            const host = getIn(doc, 'host.name');
            const user = getIn(doc, 'user.name');
            docEntities[id] = {
              ...(typeof host === 'string' && { host }),
              ...(typeof user === 'string' && { user }),
            };
            const domains = iocValuesIn(doc, DOMAIN_IOC_FIELDS);
            const ips = iocValuesIn(doc, IP_IOC_FIELDS);
            for (const { type, value } of searched) {
              if ((type === 'ip' ? ips : domains).has(value.toLowerCase())) {
                const entry = plantedIocValues.get(value) ?? { value, type, docIds: [] };
                entry.docIds.push(id);
                plantedIocValues.set(value, entry);
              }
            }
          });
        }
      }
    }
  }

  // Totality and injectivity of the sample->chain mapping (design v3 §1.2 [R2-B4c]).
  const sampleBases = Object.keys(samples).map(sampleBase);
  const mapped = Object.keys(chainOf);
  if (mapped.length !== sampleBases.length || !sampleBases.every((b) => chainOf[b])) {
    throw new Error(`sample->chain mapping is not total: ${mapped.length}/${sampleBases.length}`);
  }

  const { seeded, fixtures } = collectSeededStreams(samples);

  return {
    docEntities,
    manifestChains,
    chainOf,
    techOf,
    plantedIocs: [...plantedIocValues.values()],
    plantedBehaviours,
    seededStreams: seeded,
    fixtureStreams: fixtures,
    rIocZoneChains: deriveRIocZoneChains(samples, manifest.sinkhole_zones),
  };
};

/**
 * Techniques related by dot-floor equality (rev7_check.py `rel`): T1047.001
 * matches T1047 in either direction. Design v1 Q3 accepts parent/sub-technique.
 */
export const techniqueRelated = (a: string, b: string): boolean => {
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  return x === y || x.split('.')[0] === y || y.split('.')[0] === x;
};
