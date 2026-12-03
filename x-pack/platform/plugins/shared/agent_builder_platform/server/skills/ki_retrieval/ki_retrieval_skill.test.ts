/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isAllowedBuiltinSkill } from '@kbn/agent-builder-server/allow_lists';
import { contextEngineAiIndexTools, internalTools } from '@kbn/agent-builder-common/tools';
import { contextEngineSkillAvailability } from '../context_engine_skill_availability';
import { kiRetrievalSkill } from './ki_retrieval_skill';

describe('kiRetrievalSkill', () => {
  it('registers with stable id, name, and context-engine base path', () => {
    expect(kiRetrievalSkill.id).toBe('ki-retrieval');
    expect(kiRetrievalSkill.name).toBe('ki-retrieval');
    expect(kiRetrievalSkill.basePath).toBe('skills/platform/context-engine');
  });

  it('is present in the built-in skills allow list', () => {
    expect(isAllowedBuiltinSkill(kiRetrievalSkill.id)).toBe(true);
  });

  it('is unavailable in spaces where the Context Engine is off', () => {
    expect(kiRetrievalSkill.experimental).toBeFalsy();
    expect(kiRetrievalSkill.availability).toBe(contextEngineSkillAvailability);
  });

  it('is hidden from skill listings, since Agent Builder grants it at runtime', () => {
    expect(kiRetrievalSkill.hidden).toBe(true);
  });

  it('ships non-empty markdown content', () => {
    expect(typeof kiRetrievalSkill.content).toBe('string');
    expect(kiRetrievalSkill.content.length).toBeGreaterThan(0);
  });

  it('describes itself as the option for what recall cannot do', () => {
    const { description } = kiRetrievalSkill;

    expect(description).toContain(`what \`${internalTools.recall}\` cannot do`);
    expect(description).toContain('count or group Knowledge Indicators');
    expect(description).toContain('filter them on exact field values');
    expect(description).toContain(`when you have no \`${internalTools.recall}\` tool`);
    expect(description).not.toContain('not assigned');
    expect(description).not.toContain('FORK');
  });

  it('sends plain-text searches to recall, only when the agent has the tool', () => {
    const { content } = kiRetrievalSkill;

    expect(content).toContain(
      `For a plain-text search of AI Indices, use the \`${internalTools.recall}\` tool if you have it`
    );
    expect(content).toContain(
      `If you have no \`${internalTools.recall}\` tool, this skill is also how you search an AI Index.`
    );
    expect(content.indexOf('For a plain-text search of AI Indices')).toBeLessThan(
      content.indexOf('Load this skill to')
    );
  });

  it('does not put recall in front of counting, grouping or exact filters', () => {
    const { content } = kiRetrievalSkill;
    const flow = content.slice(content.indexOf('## Suggested retrieval flow'));

    expect(flow).toContain('1. **Discover**');
    expect(flow).not.toContain(internalTools.recall);
  });

  it('uses a target the conversation already gives before listing, and never the prompt', () => {
    const { content } = kiRetrievalSkill;

    expect(content).toContain(
      "When the conversation already gives you an AI Index's target, such as the destination in an\n`ai_index` attachment, use it."
    );
    expect(content).toContain(
      `Otherwise call \`${contextEngineAiIndexTools.listAiIndices}\` to get\nthe targets.`
    );
    expect(content).not.toContain('AI INDICES section');
  });

  it('keeps one hybrid search template, with the exact filter before FORK', () => {
    const { content } = kiRetrievalSkill;

    expect(content.match(/\| FORK\n/g)).toHaveLength(1);
    expect(content).toContain('| WHERE type == "index_metadata" AND tags:"<tag>"\n| FORK\n');
  });

  it('keeps the keyword-only template for matches with no semantic fallback', () => {
    const { content } = kiRetrievalSkill;

    expect(content).toContain('keyword-only is a valid alternative:');
    expect(content).toContain(
      '| WHERE content:"<query>" OR title:"<query>" OR description:"<query>"\n| SORT _score DESC, _id ASC\n'
    );
  });

  it('lets the query step run an unfiltered search', () => {
    expect(kiRetrievalSkill.content).toContain(
      'run the aggregation or the FORK+FUSE search through'
    );
  });

  it('queries the AI index targets in content', () => {
    expect(kiRetrievalSkill.content).toContain('FROM <targets> METADATA _id, _index, _score');
    expect(kiRetrievalSkill.content).not.toContain('FROM ai-index-*');
    expect(kiRetrievalSkill.content).not.toContain('v-ai-index-');
  });

  it('routes every AI-index query through the space-scoped query tool', () => {
    expect(kiRetrievalSkill.content).toContain(
      `every AI-index query below through\n\`${contextEngineAiIndexTools.queryAiIndices}\``
    );
    expect(kiRetrievalSkill.content).not.toContain('"filter"');
  });

  it('opens every template with the lifecycle filters the query tool also applies', () => {
    const templates = kiRetrievalSkill.content.match(
      /FROM <targets> METADATA _id, _index, _score\n/g
    );
    const withLifecycle = kiRetrievalSkill.content.match(
      /FROM <targets> METADATA _id, _index, _score\n\| WHERE governance\.lifecycle\.status IS NULL OR governance\.lifecycle\.status == "active"\n\| WHERE expires_at IS NULL OR expires_at > NOW\(\)\n/g
    );

    expect(templates?.length).toBeGreaterThan(0);
    expect(withLifecycle?.length).toBe(templates?.length);
    expect(kiRetrievalSkill.content).toContain('and `DROP governance.*`');
    expect(kiRetrievalSkill.content).toContain('switches off its filter only');
  });

  it('keeps retrieval to the AI indices assigned to the agent', () => {
    expect(kiRetrievalSkill.content).toContain('search the AI Indices assigned to you');
    expect(kiRetrievalSkill.content).toContain('`assigned_to_agent: true`');
  });

  it('filters multi-valued tags with the match operator, not equality', () => {
    expect(kiRetrievalSkill.content).toContain('AND tags:"<tag>"\n');
    expect(kiRetrievalSkill.content).toContain('Filter `tags` with `:`, not `==`');
    expect(kiRetrievalSkill.content).not.toMatch(/tags\s*==/);
  });

  it('has no referencedContent', () => {
    expect(kiRetrievalSkill.referencedContent).toHaveLength(0);
  });

  it('binds the Context Engine AI index tools', async () => {
    const toolIds = (await kiRetrievalSkill.getRegistryTools?.()) ?? [];

    expect(toolIds).toEqual(Object.values(contextEngineAiIndexTools));
  });
});
