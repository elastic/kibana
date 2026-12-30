/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreTools } from '@kbn/agent-builder-common';
import { visualizationCreationSkill } from './visualization_creation_skill';

describe('visualizationCreationSkill', () => {
  it('routes document tables to discover-session only when that skill is available', () => {
    expect(visualizationCreationSkill.content).toContain(
      'raw documents, events, search hits, or a Discover-style document table'
    );
    expect(visualizationCreationSkill.content).toContain(
      'If the discover-session skill is listed in the available or relevant skills'
    );
    expect(visualizationCreationSkill.content).toContain(platformCoreTools.createDiscoverSession);
    expect(visualizationCreationSkill.content).toContain(
      'Do **not** use chartType `"data_table"` as a substitute for that Discover table'
    );
    expect(visualizationCreationSkill.content).toContain(
      'If discover-session is not available, do not use this skill for those requests.'
    );
    expect(visualizationCreationSkill.content).toContain(
      'The user only needs other table/query output without a visualization.'
    );
  });

  it('does not load createDiscoverSession', () => {
    expect(visualizationCreationSkill.getRegistryTools?.()).toEqual([
      platformCoreTools.generateEsql,
      platformCoreTools.executeEsql,
      platformCoreTools.createVisualization,
    ]);
  });

  it('leaves default styling to the chart author for standalone visualizations', () => {
    const { content } = visualizationCreationSkill;
    expect(content).toContain('A threshold alone is not a styling request');
    expect(content).toContain('Do not prescribe additional styling in `query`');
    expect(content).toContain('Do not send a follow-up edit to remove colors or decorations');
  });

  it('finds unnamed data in one broad index search without probing it', () => {
    const { content } = visualizationCreationSkill;
    expect(content).toContain(
      'find it in one `platform.core.list_indices` call with a broad pattern around the topic (e.g. `*log*`, not `logs-*`)'
    );
    expect(content).toContain('Do not query the data before generating');
    expect(content).not.toContain('optionally probe with');
  });
});
