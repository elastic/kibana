/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import assert from 'assert';
import { createHash } from 'crypto';
import { z, lazySchema } from '@kbn/zod/v4';
import type { InvestigationExample } from '../types';
import type { OrcaExpected, OrcaRubric } from './check_prediction';
import type { ReadGcsObject } from './read_gcs_object';
import { readGcsObject } from './read_gcs_object';

/** A stored file of ORCA rubrics, pinned by location, size and content. */
export interface OrcaRubricsRelease {
  readonly uri: string;
  readonly rubrics: number;
  readonly sha256: string;
}

/**
 * ORCA's 32 rubric files (CC BY 4.0, the ORCA-bench authors) as one JSON object keyed by event id,
 * each rubric unchanged. Tasks reference them through `orca_expected.events[].event_id`. A changed
 * rubric is a new version (`v2/`); never overwrite a stored one.
 *
 * `sha256` is `getOrcaRubricsHash` of the parsed rubrics, not a checksum of the file's bytes.
 *
 * The port renders only the rubric shapes these 32 hold, so bump `sha256` only after the parity
 * test passes against the new rubrics with `ORCA_PARITY_FIXTURES` set (see
 * `__fixtures__/generate_parity_fixtures.py`): that run checks the fixture's rubrics hash to it.
 */
export const ORCA_RUBRICS_RELEASE: OrcaRubricsRelease = {
  uri: 'gs://nightshift-datasets/orca-bench/rubrics/v1/rubrics.json',
  rubrics: 32,
  sha256: '6f02f19ae6ec61dfd92d5a5e838737d9eaa4fc3421e149e65c15fda4050ee6d6',
};

const rubricsFileSchema = lazySchema(() =>
  z.record(z.string().min(1), z.record(z.string(), z.json()))
);

/**
 * Identifies the rubric set's content, independent of entry order. Object-key order counts: the
 * judge prompt renders labels and attributes in the order the rubric file lists them.
 */
export const getOrcaRubricsHash = (rubrics: ReadonlyMap<string, OrcaRubric>): string => {
  const rows = [...rubrics]
    .map(([eventId, rubric]) => ({ event_id: eventId, rubric }))
    .sort((left, right) => (left.event_id < right.event_id ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
};

/** Reads the pinned rubric release from GCS, keyed by event id, and checks its content. */
export const loadOrcaRubrics = async (
  readObject: ReadGcsObject = readGcsObject,
  release: OrcaRubricsRelease = ORCA_RUBRICS_RELEASE
): Promise<ReadonlyMap<string, OrcaRubric>> => {
  const parsed = rubricsFileSchema.safeParse(JSON.parse(await readObject(release.uri)));
  if (!parsed.success) {
    throw new Error(
      `ORCA rubrics ${release.uri} must be an object of rubrics keyed by event id: ${parsed.error.message}`
    );
  }
  const rubrics = new Map(Object.entries(parsed.data));
  assert(
    rubrics.size === release.rubrics,
    `ORCA rubrics ${release.uri} must hold ${release.rubrics} event ids, not ${rubrics.size}`
  );
  assert(
    getOrcaRubricsHash(rubrics) === release.sha256,
    'ORCA rubric content differs from the pinned release; upload and review a new version'
  );
  return rubrics;
};

const expectedSchema = lazySchema(() =>
  z.object({
    events: z.array(
      z.object({ event_id: z.string(), root_cause: z.string(), event_time: z.string() })
    ),
    current: z.string().optional(),
    quiet_window_start: z.string().nullable().optional(),
    quiet_window_end: z.string().nullable().optional(),
  })
);

/**
 * ORCA's ground truth for an example, its `tests/expected.json` as `metadata.orca_expected`.
 * Undefined for a task without one (the private medium tasks in the sampled 50); throws on one that
 * is malformed, so a broken task is never graded as a private one.
 */
export const getOrcaExpected = (
  metadata: InvestigationExample['metadata']
): OrcaExpected | undefined => {
  const { orca_expected: expected } = metadata;
  if (expected === undefined) return undefined;
  const parsed = expectedSchema.safeParse(expected);
  if (!parsed.success) {
    throw new Error(
      `ORCA task ${String(metadata.case_id)} has malformed orca_expected: ${parsed.error.message}`
    );
  }
  return parsed.data;
};

/**
 * The rubrics an incident's judge reads, in the order the verifier loads them (`sorted` over the
 * `tests/rubrics/<event_id>.json` paths), or the event ids that have no rubric.
 */
export const getOrcaRubrics = (
  { events }: OrcaExpected,
  rubrics: ReadonlyMap<string, OrcaRubric>
): { rubrics: OrcaRubric[] } | { missing: string[] } => {
  const files = [...new Set(events.map(({ event_id: eventId }) => `${eventId}.json`))].sort(
    (left, right) => (left < right ? -1 : left > right ? 1 : 0)
  );
  const ids = files.map((file) => file.slice(0, -'.json'.length));
  const found = ids
    .map((id) => rubrics.get(id))
    .filter((rubric): rubric is OrcaRubric => rubric !== undefined);
  if (found.length < ids.length) return { missing: ids.filter((id) => !rubrics.has(id)) };
  return { rubrics: found };
};

/**
 * Throws when a task's ground truth names an event the rubrics lack. Checked before any
 * investigation runs: such a task would otherwise read as having no ground truth and silently
 * leave the accuracy denominator.
 */
export const assertOrcaRubricsCover = (
  examples: ReadonlyArray<Pick<InvestigationExample, 'metadata'>>,
  rubrics: ReadonlyMap<string, OrcaRubric>
): void => {
  const uncovered = examples.flatMap(({ metadata }) => {
    const expected = getOrcaExpected(metadata);
    if (!expected || expected.events.length === 0) return [];
    const found = getOrcaRubrics(expected, rubrics);
    return 'missing' in found ? [`${metadata.case_id}: ${found.missing.join(', ')}`] : [];
  });
  if (uncovered.length === 0) return;
  throw new Error(
    `${
      uncovered.length
    } ORCA tasks name events without a rubric in the pinned release:\n- ${uncovered.join('\n- ')}`
  );
};
