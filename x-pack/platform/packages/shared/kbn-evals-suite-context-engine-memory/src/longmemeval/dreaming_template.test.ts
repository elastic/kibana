/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamingKbnClient } from './dreaming_events_task';
import {
  DREAMING_TEMPLATE_ID,
  fetchDreamingTemplate,
  hashDreamingConfig,
  resolveDreamingTemplate,
} from './dreaming_template';

const template = (overrides: { summary?: string; instructions?: string } = {}) => ({
  id: DREAMING_TEMPLATE_ID,
  summary: overrides.summary ?? 'What the index holds.',
  dreaming: {
    instructions: overrides.instructions ?? 'Record what the user says.',
    facts: [{ type: 'preference', description: 'Something the user likes.' }],
    entities: { nodes: [{ type: 'user' }] },
  },
});

describe('resolveDreamingTemplate', () => {
  it('opens the instructions with the summary, as the setup flow does', () => {
    const { config } = resolveDreamingTemplate([template()], DREAMING_TEMPLATE_ID);

    expect(config.instructions).toBe('What the index holds.\n\nRecord what the user says.');
  });

  it('keeps the facts, entities and relationships the template sets', () => {
    const { config } = resolveDreamingTemplate([template()], DREAMING_TEMPLATE_ID);

    expect(config.facts).toEqual([
      { type: 'preference', description: 'Something the user likes.' },
    ]);
    expect(config.entities).toEqual({ nodes: [{ type: 'user' }] });
  });

  it('names the templates on offer when the one asked for is missing', () => {
    expect(() => resolveDreamingTemplate([template()], 'legal_assistant')).toThrow(
      "No dreaming template 'legal_assistant'. The product offers: personal_assistant"
    );
  });

  it('gives the same hash for the same config and a different one when it changes', () => {
    const first = resolveDreamingTemplate([template()], DREAMING_TEMPLATE_ID);
    const same = resolveDreamingTemplate([template()], DREAMING_TEMPLATE_ID);
    const edited = resolveDreamingTemplate(
      [template({ instructions: 'Record what the user says and does.' })],
      DREAMING_TEMPLATE_ID
    );

    expect(first.configHash).toBe(same.configHash);
    expect(first.configHash).not.toBe(edited.configHash);
    expect(first.configHash).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe('hashDreamingConfig', () => {
  it('does not depend on the order of the keys', () => {
    expect(hashDreamingConfig({ instructions: 'a', facts: [] })).toBe(
      hashDreamingConfig({ facts: [], instructions: 'a' })
    );
  });
});

describe('fetchDreamingTemplate', () => {
  it('reads the templates from the product and resolves the one asked for', async () => {
    const request = jest.fn().mockResolvedValue({ data: { templates: [template()] } });
    const kbnClient = { request } as unknown as DreamingKbnClient;

    const resolved = await fetchDreamingTemplate({ kbnClient });

    expect(resolved.id).toBe(DREAMING_TEMPLATE_ID);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/internal/context_engine/dreaming_templates',
      })
    );
  });
});
