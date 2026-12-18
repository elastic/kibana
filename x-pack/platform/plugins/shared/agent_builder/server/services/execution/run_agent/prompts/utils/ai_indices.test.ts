/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexCatalogEntry } from '../../types';
import { getAiIndicesInstructions } from './ai_indices';

const defaultCatalog: AiIndexCatalogEntry[] = [
  {
    id: 'elastic',
    esqlTarget: 'sml-main',
    description: 'Summaries of Kibana resources such as dashboards and connectors.',
  },
];

const render = (overrides: Partial<Parameters<typeof getAiIndicesInstructions>[0]> = {}) =>
  getAiIndicesInstructions({
    enabled: true,
    catalog: defaultCatalog,
    spaceId: 'default',
    ...overrides,
  });

describe('getAiIndicesInstructions', () => {
  it('renders nothing when the run offers no memory tools', () => {
    expect(render({ enabled: false })).toBe('');
  });

  it('renders nothing for an empty catalog', () => {
    expect(render({ catalog: [] })).toBe('');
  });

  it('renders nothing when no entry resolved to a target', () => {
    expect(render({ catalog: [{ id: 'unresolved-custom' }] })).toBe('');
  });

  it('explains what an AI Index is and how it is named', () => {
    const instructions = render();

    expect(instructions).toContain('## AI INDICES');
    expect(instructions).toContain('`ai-index-idx-*`');
    expect(instructions).toContain('`ai-index-ds-*`');
  });

  it('describes KIs as context that may answer directly or lead to another source', () => {
    const instructions = render();

    expect(instructions).toContain('may answer a question directly');
    expect(instructions).toContain('help locate and use another source');
  });

  it('tells the agent to call recall when the request relates to a listed AI Index', () => {
    const instructions = render();

    expect(instructions).toContain(
      "When the user's request relates to what one of these AI Indices describes, call `recall` with the request as a plain-text query before broader retrieval."
    );
    expect(instructions.indexOf('Available to this agent:')).toBeLessThan(
      instructions.indexOf('call `recall`')
    );
  });

  it('tells the agent not to call recall for unrelated requests, except for an earlier conversation', () => {
    expect(render()).toContain(
      'If no AI Index relates to the request and the user does not refer to an earlier conversation, do not call `recall`.'
    );
  });

  it("tells the agent that recall searches the AI Indices by default, and the user's earlier conversations and memories only when needed", () => {
    const instructions = render();

    expect(instructions).toContain('`recall` searches these AI Indices by default.');
    expect(instructions).toContain(
      "Search the current user's earlier conversations and saved memories only when the request needs them"
    );
    expect(instructions).toContain(
      'with `include` set to `session_events` for what was said, `session_memory` for saved memories, or both.'
    );
  });

  it('tells the agent to go deeper with terms from the request or the KIs, and to read one conversation by its session_id', () => {
    const instructions = render();

    expect(instructions).toContain(
      "Use terms from the user's request or from the KIs as the query"
    );
    expect(instructions).toContain(
      'To read more of one conversation, call `recall` again with its `session_id` in `session_ids` and `include` set to `session_events`.'
    );
  });

  it('tells the agent to judge an AI Index with no description by its ID', () => {
    expect(render()).toContain('Judge an AI Index with no description by its ID.');
  });

  it('continues with other relevant sources when the results do not cover the question', () => {
    expect(render()).toContain(
      'If the results do not cover the question, continue with other relevant data or tools.'
    );
  });

  it('renders each catalog entry with its registry ID and description', () => {
    const instructions = render();

    expect(instructions).toContain('Available to this agent:');
    expect(instructions).toContain(
      '- Registry ID: `elastic` — Summaries of Kibana resources such as dashboards and connectors.'
    );
  });

  it('renders every catalog entry, including custom AI Indices', () => {
    const instructions = render({
      catalog: [
        ...defaultCatalog,
        { id: 'my-custom', esqlTarget: 'ai-index-idx-custom', description: 'Support tickets.' },
      ],
    });

    expect(instructions).toContain('- Registry ID: `elastic` — Summaries of Kibana resources');
    expect(instructions).toContain('- Registry ID: `my-custom` — Support tickets.');
  });

  it('leaves the ES|QL targets to the ki-retrieval skill', () => {
    const instructions = render({
      catalog: [
        ...defaultCatalog,
        { id: 'my-custom', esqlTarget: 'ai-index-idx-custom', description: 'Support tickets.' },
      ],
    });

    expect(instructions).not.toContain('ES|QL target');
    expect(instructions).not.toContain('sml-main');
    expect(instructions).not.toContain('ai-index-idx-custom');
  });

  it('omits unresolved entries from the available list, keeping the resolved ones', () => {
    const instructions = render({ catalog: [...defaultCatalog, { id: 'unresolved-custom' }] });

    expect(instructions).toContain('Available to this agent:');
    expect(instructions).toContain('- Registry ID: `elastic` — ');
    expect(instructions).not.toContain('unresolved-custom');
  });

  it('renders only the registry ID for an entry without a description', () => {
    const instructions = render({ catalog: [{ id: 'bare-id', esqlTarget: 'bare-target' }] });

    expect(instructions).toContain('- Registry ID: `bare-id`\n');
    expect(instructions).not.toContain('`bare-id` —');
  });

  it('points at the ki-retrieval skill for what recall cannot do, after the recall rule', () => {
    const instructions = render();

    expect(instructions).toContain(
      'From AI Indices `recall` returns the best-matching KIs only. To count or group KIs, or to filter them on exact field values such as type or tag, load the `ki-retrieval` skill.'
    );
    expect(instructions.indexOf('call `recall`')).toBeLessThan(
      instructions.indexOf('load the `ki-retrieval` skill')
    );
    expect(instructions).not.toContain('/skills/');
  });

  it('leaves the list/describe/query guidance to the skill', () => {
    const instructions = render();

    expect(instructions).not.toContain('list_ai_indices');
    expect(instructions).not.toContain('describe_ai_index');
    expect(instructions).not.toContain('query_ai_indices');
    expect(instructions).not.toContain('sml_');
  });

  it("routes everything other than AI Indices to the agent's other data tools", () => {
    const instructions = render();

    expect(instructions).toContain('Query everything else');
    expect(instructions).toContain('including a source a KI points you to');
    expect(instructions).toContain('`generate_esql`');
    expect(instructions).toContain('`execute_esql`');
  });

  it('names the space the conversation runs in', () => {
    const instructions = render({ spaceId: 'marketing' });

    expect(instructions).toContain('This conversation runs in the space `marketing`');
  });

  it('carries no space filter for the agent to copy', () => {
    const instructions = render({ spaceId: 'marketing' });

    expect(instructions).not.toContain('permissions.kibana.privileges');
    expect(instructions).not.toContain('"filter"');
    expect(instructions).not.toContain('ignore_unmapped');
    expect(instructions).not.toContain('verbatim');
  });
});
