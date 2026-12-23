/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import { canonicalJson, sha256 } from './canonical';
import { ASSUMED_PROFILES } from './recurrence';
import { SCHEMA_VERSION } from './schema';
import type { CorpusRecord, Manifest } from './schema';

export const CORPUS_FILE = 'corpus.jsonl';
export const MANIFEST_FILE = 'manifest.json';

const tally = (values: string[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
};

const sortedById = (records: CorpusRecord[]): CorpusRecord[] =>
  [...records].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export const buildManifest = (
  records: CorpusRecord[],
  seed: string,
  recurrenceProfile?: string
): Manifest => ({
  schemaVersion: SCHEMA_VERSION,
  seed,
  ...(recurrenceProfile && recurrenceProfile !== 'none'
    ? {
        recurrence: {
          profile: recurrenceProfile,
          assumed: ASSUMED_PROFILES.some((name) => name === recurrenceProfile),
        },
      }
    : {}),
  recordCount: records.length,
  corpusHash: sha256(sortedById(records).map(canonicalJson).join('\n')),
  counts: {
    byTruth: tally(records.map((record) => record.truth)),
    bySplit: tally(records.map((record) => record.split)),
    byProvenance: tally(records.map((record) => record.provenance)),
    byKind: tally(records.map((record) => record.kind)),
  },
});

export const writeCorpus = (
  records: CorpusRecord[],
  dir: string,
  seed: string,
  recurrenceProfile?: string
): Manifest => {
  fs.mkdirSync(dir, { recursive: true });
  const manifest = buildManifest(records, seed, recurrenceProfile);
  fs.writeFileSync(
    path.join(dir, CORPUS_FILE),
    `${sortedById(records).map(canonicalJson).join('\n')}\n`
  );
  fs.writeFileSync(path.join(dir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
};

export const readCorpus = (dir: string): { records: CorpusRecord[]; manifest: Manifest } => ({
  records: fs
    .readFileSync(path.join(dir, CORPUS_FILE), 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as CorpusRecord),
  manifest: JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8')) as Manifest,
});
