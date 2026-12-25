/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { readCorpus } from '@kbn/alert-triage-testbed';
import { readProfile } from '@kbn/alert-triage-eval-runner';
import { planLines, planRun } from '../src/plan_run';

const USAGE = `Replays generated alerts through the alert triage worker.

  replay plan <corpus dir> --profile <file> [--seed <text>] [--split dev|test]

plan draws the alerts and prints what a run would write and what the worker is expected to do. It
writes nothing and needs no stack.`;

const args = process.argv.slice(2);

const flag = (name: string, fallback: string): string => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};

const planCommand = (): number => {
  const corpusDir = args[1];
  if (!corpusDir) throw new Error('plan needs a corpus directory');
  const profile = readProfile(flag('--profile', ''));
  const split = flag('--split', 'dev');
  if (split !== 'dev' && split !== 'test') throw new Error('--split must be dev or test');
  const { records } = readCorpus(path.resolve(corpusDir));
  const plan = planRun({ records, profile, seed: flag('--seed', 'replay-1'), split });
  planLines(plan, profile).forEach((line) => process.stdout.write(`${line}\n`));
  return 0;
};

const main = (): number => {
  if (args[0] === 'plan') return planCommand();
  process.stdout.write(`${USAGE}\n`);
  return args.length ? 1 : 0;
};

process.exitCode = main();
