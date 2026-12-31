#!/usr/bin/env node
/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Rewrites validate_hunt_match_prompt.fixture.json with the prompt validateHuntMatch sends today
 * for each pinned input. Run it only after the match validation eval has measured that prompt.
 *
 * Usage:
 *   node x-pack/solutions/security/plugins/alertzero/scripts/regenerate_hunt_match_prompt_fixture.js \
 *     --note "<what the eval measured, and when>" [--out <path>]
 *
 *   --note  Required. Stored as `generated_from`.
 *   --out   Where to write (default: the fixture itself). Point it elsewhere to preview the change.
 */

require('@kbn/setup-node-env');
const { readFileSync, writeFileSync } = require('fs');
const { resolve } = require('path');
const {
  validateHuntMatch,
} = require('../server/services/watches/hunt/validation/validate_hunt_match');

const FIXTURE_PATH = resolve(
  __dirname,
  '../server/services/watches/hunt/validation/validate_hunt_match_prompt.fixture.json'
);

const readFlag = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
};

const promptSentFor = async (input) => {
  let prompt = '';
  const model = {
    connector: { connectorId: 'prompt-only', metadata: {} },
    chatModel: {
      withStructuredOutput: () => ({
        invoke: async (sent) => {
          prompt = sent;
          return { verdict: 'inconclusive', severity: 'medium', reason: 'reason', row_ids: [] };
        },
      }),
    },
    inferenceClient: {},
  };
  await validateHuntMatch({ model, input });
  return prompt;
};

// The fixture keeps a column named id in place of the row id, the one change
// validate_hunt_match.test.ts applies back before it compares.
const withColumnIds = (prompt, input) =>
  input.rows.reduce(
    (text, { fields }, index) =>
      typeof fields.id === 'string'
        ? text.replace(`{"id":"r${index + 1}",`, `{"id":${JSON.stringify(fields.id)},`)
        : text,
    prompt
  );

const run = async () => {
  const note = readFlag('note');
  if (!note) {
    throw new Error('Pass --note "<what the eval measured, and when>"');
  }
  const out = resolve(readFlag('out') ?? FIXTURE_PATH);
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
  const cases = [];
  for (const pinned of fixture.cases) {
    cases.push({
      ...pinned,
      prompt: withColumnIds(await promptSentFor(pinned.input), pinned.input),
    });
  }
  writeFileSync(out, `${JSON.stringify({ ...fixture, generated_from: note, cases }, null, 2)}\n`);
  process.stdout.write(`Wrote ${cases.length} pinned prompts to ${out}\n`);
};

run().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
