/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Step } from '@kbn/workflows';
import { buildSectionAiPrompt } from './section_ai_prompt';

const section = (overrides: Record<string, unknown>) =>
  ({ name: 'enrich_alert', type: 'section', steps: [], ...overrides }) as unknown as Step;

describe('buildSectionAiPrompt', () => {
  it('names the section and gives its description as the brief', () => {
    const prompt = buildSectionAiPrompt(
      section({ title: 'Enrich the alert', description: 'Look up the host and the user.' })
    );
    expect(prompt).toContain('"enrich_alert"');
    expect(prompt).toContain('Title: Enrich the alert');
    expect(prompt).toContain('Description: Look up the host and the user.');
  });

  it('leaves out the title when the section has none', () => {
    const prompt = buildSectionAiPrompt(section({ description: 'Look up the host.' }));
    expect(prompt).not.toContain('Title:');
  });

  it('keeps a multi-line description whole', () => {
    const prompt = buildSectionAiPrompt(section({ description: 'First line.\nSecond line.' }));
    expect(prompt).toContain('Description: First line.\nSecond line.');
  });

  it('teaches what a section is, since the agent has no docs for it', () => {
    const prompt = buildSectionAiPrompt(section({ description: 'Anything.' }));
    expect(prompt).toContain('is a section');
    expect(prompt).toContain('- name: enrich_alert\n  type: section\n  steps:');
  });

  it('keeps the agent from retyping the section', () => {
    const prompt = buildSectionAiPrompt(section({ description: 'Anything.' }));
    expect(prompt).toContain('Keep `type: section`');
    expect(prompt).toContain('Do not rename it, retype it');
  });

  it('confines the agent to the section and rules out nesting', () => {
    const prompt = buildSectionAiPrompt(section({ description: 'Anything.' }));
    expect(prompt).toContain("only inside this section's `steps` list");
    expect(prompt).toContain('unchanged, triggers included');
    expect(prompt).toMatch(/not add a `type: section` step inside it/);
  });

  it('asks for the given description, in place of the section’s own', () => {
    const prompt = buildSectionAiPrompt(
      section({ description: 'Old text.' }),
      'Pull the alerts and group them.'
    );
    expect(prompt).toContain('Description: Pull the alerts and group them.');
    expect(prompt).not.toContain('Old text.');
  });

  it('asks for the given description when the section has none', () => {
    const prompt = buildSectionAiPrompt(section({}), 'Pull the alerts.');
    expect(prompt).toContain('Description: Pull the alerts.');
  });

  it('falls back to the section’s description when the given one is blank', () => {
    const prompt = buildSectionAiPrompt(section({ description: 'Own text.' }), '   ');
    expect(prompt).toContain('Description: Own text.');
  });
});
