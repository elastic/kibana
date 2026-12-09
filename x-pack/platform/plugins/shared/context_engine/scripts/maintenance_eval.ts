/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import { Client } from '@elastic/elasticsearch';
import { createFailError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import {
  MAINTENANCE_CONFIDENCE_LEVELS,
  MAINTENANCE_CONFLICT_POLICIES,
  MAINTENANCE_CONFLICT_RESOLUTIONS,
  MAINTENANCE_CONFLICT_WINNERS,
  MAINTENANCE_TIE_POLICIES,
} from '../common/dreaming';
import { createKibanaCall } from './maintenance_eval/helpers';
import { runMaintenancePasses, type ConflictKnobInputs } from './maintenance_eval/run';
import {
  scoreMaintenance,
  writeSweepSummary,
  type MaintenanceScore,
} from './maintenance_eval/score';
import { seedMaintenanceCases } from './maintenance_eval/seed';
import { getConnectionConfig } from './seed_ki_sample_data/lib/connection_config';

type Command = 'seed' | 'run' | 'score' | 'all';

const DEFAULT_AI_INDEX_ID = 'eval-maint';
const DEFAULT_BATCH_SIZE = 250;
const DEFAULT_OUT_DIR = path.resolve(REPO_ROOT, 'data/context_engine_maintenance_eval');
const DEFAULT_SEED_RUN = 'mem-v5-1';
const SEED_AI_INDEX = 'eval-personal-memories';

const flagString = (flags: Record<string, unknown>, key: string): string | undefined => {
  const value = flags[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

const validateEnum = (
  value: string | undefined,
  allowed: readonly string[],
  flag: string
): void => {
  if (value !== undefined && !allowed.includes(value)) {
    throw createFailError(`Invalid --${flag} "${value}". Expected one of: ${allowed.join(', ')}`);
  }
};

const resolveSeedInputs = (
  flags: Record<string, unknown>
): { dumpPath: string; memoriesPath: string } => {
  const dumpFlag = flagString(flags, 'dump');
  const memoriesFlag = flagString(flags, 'memories');
  if (dumpFlag && memoriesFlag) {
    return { dumpPath: path.resolve(dumpFlag), memoriesPath: path.resolve(memoriesFlag) };
  }
  const dataDir = path.resolve(
    flagString(flags, 'data-dir') ?? path.join(REPO_ROOT, 'data/context_engine_dreaming_eval')
  );
  const seedRun = flagString(flags, 'seed-run') ?? DEFAULT_SEED_RUN;
  const dumpPath = dumpFlag
    ? path.resolve(dumpFlag)
    : path.join(dataDir, 'runs', seedRun, SEED_AI_INDEX);
  const memoriesPath = memoriesFlag
    ? path.resolve(memoriesFlag)
    : path.join(dataDir, 'longmemeval_s/memories.json');
  if (!fs.existsSync(dumpPath) || !fs.existsSync(memoriesPath)) {
    throw createFailError(
      `Missing seed inputs (${dumpPath} or ${memoriesPath}). Pass --data-dir <dreaming_eval_data_dir> or --dump + --memories.`
    );
  }
  return { dumpPath, memoriesPath };
};

run(
  async ({ flags, log }) => {
    const positional = Array.isArray(flags._) ? flags._.map(String) : [];
    const command = (positional[0] ?? 'all') as Command;
    if (!['seed', 'run', 'score', 'all'].includes(command)) {
      throw createFailError(`Unknown command "${command}". Expected seed | run | score | all.`);
    }

    const aiIndexId = flagString(flags, 'ai-index-id') ?? DEFAULT_AI_INDEX_ID;
    const space = flagString(flags, 'space') ?? 'default';
    const connectorId = flagString(flags, 'connector-id');
    const batchSize = Number(flagString(flags, 'batch-size') ?? DEFAULT_BATCH_SIZE);
    const outDir = path.resolve(flagString(flags, 'out-dir') ?? DEFAULT_OUT_DIR);
    const skipReadOnly = Boolean(flags['skip-readonly']);

    const rawResolutions = flagString(flags, 'conflict-resolution');
    const conflictResolutions = rawResolutions
      ? rawResolutions
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    for (const preset of conflictResolutions) {
      validateEnum(preset, MAINTENANCE_CONFLICT_RESOLUTIONS, 'conflict-resolution');
    }

    const conflictPolicy = flagString(flags, 'conflict-policy');
    const conflictWinner = flagString(flags, 'conflict-winner');
    const minConfidence = flagString(flags, 'min-confidence');
    const onTie = flagString(flags, 'on-tie');
    validateEnum(conflictPolicy, MAINTENANCE_CONFLICT_POLICIES, 'conflict-policy');
    validateEnum(conflictWinner, MAINTENANCE_CONFLICT_WINNERS, 'conflict-winner');
    validateEnum(minConfidence, MAINTENANCE_CONFIDENCE_LEVELS, 'min-confidence');
    validateEnum(onTie, MAINTENANCE_TIE_POLICIES, 'on-tie');

    const knobs: Omit<ConflictKnobInputs, 'conflictResolution'> = {
      conflictPolicy,
      conflictWinner,
      minConfidence,
      onTie,
    };
    const sweepPresets = conflictResolutions.length > 1 ? conflictResolutions : undefined;

    if (command === 'score') {
      if (sweepPresets) {
        const scores = sweepPresets.map((preset) => scoreMaintenance(path.join(outDir, preset)));
        writeSweepSummary(outDir, scores);
        return;
      }
      const targetDir =
        conflictResolutions.length === 1 &&
        fs.existsSync(path.join(outDir, conflictResolutions[0], 'runs.json'))
          ? path.join(outDir, conflictResolutions[0])
          : outDir;
      scoreMaintenance(targetDir);
      return;
    }

    const connection = await getConnectionConfig(flags, log);
    const esClient = new Client({
      node: connection.esUrl,
      auth: { username: connection.username, password: connection.password },
      requestTimeout: 120_000,
      tls: { rejectUnauthorized: false },
    });
    const kibana = createKibanaCall(connection, space);

    try {
      if (command === 'seed' || command === 'all') {
        await seedMaintenanceCases({
          esClient,
          kibana,
          aiIndexId,
          space,
          connectorId,
          batchSize,
          conflictResolution: conflictResolutions[0],
          inputs: resolveSeedInputs(flags),
          outDir,
        });
      }

      if (command === 'run' || command === 'all') {
        const seededSnapshotPath = path.join(outDir, 'seeded.json');
        const hasSeededSnapshot = fs.existsSync(seededSnapshotPath);

        if (sweepPresets) {
          if (!hasSeededSnapshot) {
            throw createFailError(
              `Sweeping multiple --conflict-resolution presets requires ${seededSnapshotPath} (run "seed" or "all" first)`
            );
          }
          const scores: MaintenanceScore[] = [];
          let applyWorkflowId: string | undefined;
          for (let i = 0; i < sweepPresets.length; i++) {
            const preset = sweepPresets[i];
            const presetDir = path.join(outDir, preset);
            const result = await runMaintenancePasses({
              esClient,
              kibana,
              aiIndexId,
              space,
              connectorId,
              batchSize,
              outDir: presetDir,
              seededSnapshotPath,
              skipReadOnlyChecks: skipReadOnly || i > 0,
              existingApplyWorkflowId: applyWorkflowId,
              knobs: {
                conflictResolution: preset,
                ...knobs,
              },
            });
            applyWorkflowId = result.applyWorkflowId;
            scores.push(scoreMaintenance(presetDir));
          }
          writeSweepSummary(outDir, scores);
          return;
        }

        await runMaintenancePasses({
          esClient,
          kibana,
          aiIndexId,
          space,
          connectorId,
          batchSize,
          outDir,
          seededSnapshotPath:
            command === 'run' && hasSeededSnapshot ? seededSnapshotPath : undefined,
          skipReadOnlyChecks: skipReadOnly,
          knobs: {
            conflictResolution: conflictResolutions[0],
            ...knobs,
          },
        });
      }

      if (command === 'all') {
        scoreMaintenance(outDir);
      }
    } finally {
      await esClient.close();
    }
  },
  {
    description:
      'Seed, run, and score Context Engine Dreaming Maintenance across conflict resolution slider presets.',
    flags: {
      string: [
        'ai-index-id',
        'space',
        'connector-id',
        'batch-size',
        'data-dir',
        'seed-run',
        'dump',
        'memories',
        'out-dir',
        'conflict-resolution',
        'conflict-policy',
        'conflict-winner',
        'min-confidence',
        'on-tie',
        'es-url',
        'es-username',
        'es-password',
        'kibana-url',
      ],
      boolean: ['skip-readonly'],
      help: `
        Commands: seed | run | score | all (default: all)

        --conflict-resolution <preset[,preset...]>
                               Slider preset(s): review_all | conservative | balanced | auto
                               Pass a comma-separated list (e.g. review_all,conservative,balanced,auto)
                               to sweep multiple presets from the same seeded snapshot.
        --conflict-policy <p>  Advanced override: review_all | changed_only | both
        --conflict-winner <w>  Advanced override: recency | occurrences | consistent
        --min-confidence <c>   Advanced override: low | medium | high
        --on-tie <t>           Advanced override: needs_review | auto
        --data-dir <dir>       Dreaming eval data folder holding runs/ and longmemeval_s/memories.json
        --seed-run <id>        Baseline dreaming eval run id under <data-dir>/runs/ (default: ${DEFAULT_SEED_RUN})
        --dump <file|dir>      Explicit baseline KIs JSON file or run sample dir
        --memories <file>      Explicit baseline session memories JSON
        --skip-readonly        Skip report and dry_run passes when iterating quickly
        --out-dir <dir>        Output directory (default: data/context_engine_maintenance_eval)
        --ai-index-id <id>     Evaluation AI index id (default: ${DEFAULT_AI_INDEX_ID})
        --space <id>           Kibana space id (default: default)
        --connector-id <id>    Optional LLM connector id
        --batch-size <n>       Sweep batch size (default: ${DEFAULT_BATCH_SIZE})
      `,
    },
  }
);
