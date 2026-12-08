/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import DREAMING_YAML from './dreaming.yaml';
import TRANSCRIPT_DREAMING_YAML from './dreaming_transcripts.yaml';
import MAINTENANCE_YAML from './maintenance.yaml';
import RELATIONSHIPS_YAML from './relationships.yaml';

interface Step {
  name: string;
  type: string;
  steps?: Step[];
  with?: Record<string, unknown>;
}

interface Definition {
  triggers: Array<{ type: string; inputs?: { properties: Record<string, unknown> } }>;
  steps: Step[];
}

const readDefinition = (yaml: string) => parse(yaml) as Definition;

const flatten = (steps: Step[]): Step[] =>
  steps.flatMap((step) => [step, ...flatten(step.steps ?? [])]);

describe.each([
  ['dreaming.yaml', DREAMING_YAML],
  ['dreaming_transcripts.yaml', TRANSCRIPT_DREAMING_YAML],
  ['relationships.yaml', RELATIONSHIPS_YAML],
  ['maintenance.yaml', MAINTENANCE_YAML],
])('%s first run window', (_file, yaml) => {
  const definition = readDefinition(yaml);

  it('starts 7 days back on a first run, and never reads further back than 30 days on its own', () => {
    const lastRun = flatten(definition.steps).find((step) => step.type === 'workflow.getLastRun');

    expect(lastRun?.with).toEqual({ default_hours: 168, max_hours: 720 });
  });

  it('takes an optional since on demand, as the one-off catch-up of an older backlog', () => {
    const manual = definition.triggers.find((trigger) => trigger.type === 'manual');

    expect(manual?.inputs?.properties.since).toEqual(
      expect.objectContaining({ type: 'string', description: expect.stringContaining('ISO 8601') })
    );
  });

  it('does not clamp since, so it can reach back past the 30 day limit', () => {
    const text = JSON.stringify(definition.steps);

    expect(text).toContain('inputs.since');
    expect(text).not.toMatch(/inputs\.since[^"]*max_hours/);
  });
});

describe.each([
  ['dreaming.yaml', DREAMING_YAML],
  ['dreaming_transcripts.yaml', TRANSCRIPT_DREAMING_YAML],
])('%s saved cursor window', (_file, yaml) => {
  it('moves a saved cursor older than 30 days forward to that age', () => {
    const cursor = flatten(readDefinition(yaml).steps).find(
      (step) => step.type === 'context-engine.getDreamingCursor'
    );

    expect(cursor?.with).toEqual(expect.objectContaining({ max_hours: 720 }));
  });
});
