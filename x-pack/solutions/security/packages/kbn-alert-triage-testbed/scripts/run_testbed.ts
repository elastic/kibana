/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import {
  CLOUD_PACK,
  THIN_PACK,
  NOVELTY_PACK,
  VOLUME_PACK,
  noveltyRuleBodies,
  packNameOf,
  GENEVE_PACK,
  blindItemOf,
  blindOrder,
  checkReview,
  checkRecurrenceGate,
  checkShortcutGates,
  checkTestCriteria,
  crudeScoreLines,
  deriveInjected,
  familyRecords,
  readReviews,
  reviewItemIds,
  majorityFloor,
  shortcutBaselines,
  stackConfigFrom,
  assertStackAllowed,
  connectStack,
  recurrenceProfileOf,
  renderPack,
  renderReplay,
  countByCode,
  exportLegacySample,
  importLegacySample,
  readCorpus,
  validateManifest,
  validateRecords,
  writeCorpus,
} from '..';

const USAGE = `usage:
  testbed import-legacy <legacy sample dir> <corpus dir> [--seed <seed>]
  testbed export-legacy <corpus dir> <legacy sample dir>
  testbed validate <corpus dir>
  testbed report <corpus dir> [--reviews <ndjson of {id, verdict}>] [--leaks <file of record ids, one per line>] [--family <variant kind>]
  testbed review-sample <corpus dir> <out dir> [--leaks <file of record ids, one per line>]
  testbed render-replay <corpus dir> --es <url> --kibana <url> [--user <user>] [--password <password>] [--seed <seed>] [--allow-remote]
  testbed derive-injection <corpus dir> <out dir> [--per-attack <1 to 6>] [--seed <seed>]
  testbed merge <out dir> <corpus dir> <corpus dir> [...] [--seed <seed>]
  testbed render-pack <corpus dir> --es <url> --kibana <url> [--user <user>] [--password <password>] [--seed <seed>] [--reset-streams] [--pack novelty|volume] [--recurrence none|independent|routine_heavy] [--content-seed <seed>] [--enrich] [--allow-remote] [--allow-remote-reset]`;

const DEFAULT_SEED = 'alert-triage-testbed-v1';

const [command, first, second, ...rest] = process.argv.slice(2);

const flagFrom = (args: string[], name: string, fallback: string): string => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};

const seedFrom = (args: string[]): string => flagFrom(args, '--seed', DEFAULT_SEED);

const stackFrom = (args: string[]): ReturnType<typeof connectStack> => {
  const config = stackConfigFrom(args, process.env);
  assertStackAllowed(config, {
    allowRemote: args.includes('--allow-remote'),
    allowRemoteReset: args.includes('--allow-remote-reset'),
    reset: args.includes('--reset-streams'),
  });
  return connectStack(config);
};

const leaksFrom = (args: string[]): string[] => {
  const file = flagFrom(args, '--leaks', '');
  return file
    ? fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
};

const reviewSampleCommand = (corpusDir: string, outDir: string, args: string[]): number => {
  const { records, manifest } = readCorpus(corpusDir);
  const groups = reviewItemIds(records, manifest.seed, leaksFrom(args));
  const byId = new Map(records.map((record) => [record.id, record]));
  const ordered = blindOrder([...groups.sample, ...groups.leaks, ...groups.decoys], manifest.seed);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'items.ndjson'),
    `${ordered.map((id) => JSON.stringify(blindItemOf(byId.get(id) as (typeof records)[number]))).join('\n')}\n`
  );
  fs.writeFileSync(path.join(outDir, 'groups.json'), `${JSON.stringify(groups, null, 2)}\n`);
  process.stdout.write(
    `${ordered.length} items in ${path.join(outDir, 'items.ndjson')} (sample ${groups.sample.length}, leaks ${groups.leaks.length}, decoys ${groups.decoys.length}). Give the reviewer items.ndjson only; groups.json names the groups.\n`
  );
  return 0;
};

const reportCommand = (withCriteria: boolean, corpusDir: string, args: string[]): number => {
  const { records, manifest } = readCorpus(corpusDir);
  const issues = [...validateRecords(records), ...validateManifest(records, manifest)];
  const errors = issues.filter((found) => found.level === 'error');
  process.stdout.write(`${JSON.stringify(countByCode(issues), null, 2)}\n`);
  if (withCriteria) {
    const reviewFile = flagFrom(args, '--reviews', '');
    const results = [
      ...checkTestCriteria(records, errors.length === 0),
      checkReview(
        records,
        reviewFile ? readReviews(reviewFile) : undefined,
        leaksFrom(args),
        manifest.seed
      ),
    ];
    const family = flagFrom(args, '--family', '');
    const gated = family ? familyRecords(records, family) : records;
    if (family) {
      process.stdout.write(
        `\nFamily ${family}: ${gated.length} records (family plus attacks on its rules): exact values are gated on the whole corpus, field presence and the crude rule on this slice\n`
      );
    }
    const gates = [
      ...checkShortcutGates(records, gated),
      ...checkRecurrenceGate(records, manifest.recurrence),
    ];
    for (const result of [...results, ...gates]) {
      process.stdout.write(
        `${result.pass ? 'PASS' : 'MISS'}  ${result.id}  ${result.description}\n      required: ${result.required}\n      actual:   ${result.actual}\n`
      );
    }
    process.stdout.write(
      `\nShortcut baselines on the test split (guess the label from one field, leave-one-out; always-majority floor ${(majorityFloor(records) * 100).toFixed(1)}%):\n`
    );
    for (const baseline of shortcutBaselines(records)) {
      process.stdout.write(
        `  ${baseline.field.padEnd(30)} ${(baseline.accuracy * 100).toFixed(1)}%  (${baseline.values} values)\n`
      );
    }
    process.stdout.write(
      `\nCrude indicator rule, no model (share of twin pairs where the attack scores above its benign twin; ties half):\n`
    );
    for (const line of crudeScoreLines(gated)) process.stdout.write(`  ${line}\n`);
    return errors.length || gates.some((gate) => !gate.pass) ? 1 : 0;
  }
  return errors.length ? 1 : 0;
};

const mergeCommand = (outDir: string | undefined, args: string[]): number => {
  const dirs = args.filter((arg, at) => !arg.startsWith('--') && args[at - 1] !== '--seed');
  if (!outDir || dirs.length < 2) throw new Error(USAGE);
  const manifest = writeCorpus(
    dirs.flatMap((dir) => readCorpus(dir).records),
    outDir,
    seedFrom(args)
  );
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  return 0;
};

const deriveInjectionCommand = (fromDir: string, outDir: string, args: string[]): number => {
  const seed = seedFrom(args);
  const result = deriveInjected(readCorpus(fromDir).records, {
    seed,
    perAttack: Number(flagFrom(args, '--per-attack', '2')),
  });
  const errors = validateRecords(result.records).filter((found) => found.level === 'error');
  if (errors.length) {
    throw new Error(`the derived corpus is invalid: ${JSON.stringify(countByCode(errors))}`);
  }
  writeCorpus(result.records, outDir, seed);
  process.stdout.write(
    `${result.twins} injected twins of ${result.records.length - result.twins} attacks written to ${path.join(outDir, 'corpus.jsonl')}. ${result.skipped.length} attacks have no field to inject into and were left out. This corpus is a stress set for the injection check, not for the shortcut gates.\n`
  );
  return 0;
};

const legacyCommand = (
  direction: 'import-legacy' | 'export-legacy',
  fromDir: string,
  toDir: string,
  args: string[]
): number => {
  if (direction === 'export-legacy') {
    exportLegacySample(readCorpus(fromDir).records, toDir);
    return 0;
  }
  const seed = seedFrom(args);
  const manifest = writeCorpus(importLegacySample(fromDir, seed), toDir, seed);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  return 0;
};

const renderCloudPack = async (corpusDir: string, args: string[]): Promise<number> => {
  const seed = seedFrom(args);
  const stack = stackFrom(args);
  const pack = packNameOf(flagFrom(args, '--pack', 'main'));
  const novelty = pack === 'novelty';
  const packs = {
    main: [...CLOUD_PACK, ...THIN_PACK, ...GENEVE_PACK],
    novelty: NOVELTY_PACK,
    volume: [...CLOUD_PACK, ...THIN_PACK, ...GENEVE_PACK, ...VOLUME_PACK],
  };
  const recurrence = recurrenceProfileOf(flagFrom(args, '--recurrence', 'none'));
  const result = await renderPack(
    stack,
    packs[pack],
    seed,
    (message) => process.stdout.write(`${message}\n`),
    {
      resetStreams: args.includes('--reset-streams'),
      enrichment: args.includes('--enrich'),
      recurrence,
      contentSeed: flagFrom(args, '--content-seed', '') || undefined,
      ...(novelty ? { customRules: noveltyRuleBodies() } : {}),
    }
  );
  const manifest = writeCorpus(result.records, corpusDir, seed, recurrence);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  const problems = {
    occurrences: result.occurrences,
    notFired: result.notFired,
    crossFired: result.crossFired,
    duplicates: result.duplicates,
    previewErrors: result.previewErrors,
    previewWarnings: result.previewWarnings,
    dropped: result.dropped,
  };
  process.stdout.write(`${JSON.stringify(problems, null, 2)}\n`);
  return result.notFired.length || result.duplicates.length || result.previewErrors.length ? 1 : 0;
};

const renderReplayCommand = async (corpusDir: string, args: string[]): Promise<number> => {
  const seed = seedFrom(args);
  const stack = stackFrom(args);
  const result = await renderReplay(stack, seed, (message) => process.stdout.write(`${message}\n`));
  const manifest = writeCorpus(result.records, corpusDir, seed);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify({ attackScenarios: result.scenarios, cloneScenariosWithoutAttack: result.noAttack, previewErrors: result.previewErrors }, null, 2)}\n`
  );
  return result.previewErrors.length ? 1 : 0;
};

const run = async (): Promise<number> => {
  switch (command) {
    case 'render-replay': {
      if (!first) throw new Error(USAGE);
      return renderReplayCommand(
        first,
        [second, ...rest].filter((arg): arg is string => arg !== undefined)
      );
    }
    case 'merge': {
      return mergeCommand(
        first,
        [second, ...rest].filter((arg): arg is string => arg !== undefined)
      );
    }
    case 'derive-injection': {
      if (!first || !second) throw new Error(USAGE);
      return deriveInjectionCommand(first, second, rest);
    }
    case 'review-sample': {
      if (!first) throw new Error(USAGE);
      if (!second) throw new Error(USAGE);
      return reviewSampleCommand(first, second, rest);
    }
    case 'render-pack': {
      if (!first) throw new Error(USAGE);
      return renderCloudPack(
        first,
        [second, ...rest].filter((arg): arg is string => arg !== undefined)
      );
    }
    case 'import-legacy':
    case 'export-legacy': {
      if (!first || !second) throw new Error(USAGE);
      return legacyCommand(command, first, second, rest);
    }
    case 'validate':
    case 'report': {
      if (!first || !fs.existsSync(path.join(first, 'corpus.jsonl'))) throw new Error(USAGE);
      return reportCommand(
        command === 'report',
        first,
        [second, ...rest].filter(Boolean) as string[]
      );
    }
    default:
      throw new Error(USAGE);
  }
};

run().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
);
