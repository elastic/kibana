/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreTools } from '@kbn/agent-builder-common';
import { getFdsDetectionGuidance } from '@kbn/agent-builder-visualizations-server';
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
      platformCoreTools.executeWorkflow,
      platformCoreTools.createVisualization,
    ]);
  });

  it('finds unnamed data in one broad index search without probing it', () => {
    const { content } = visualizationCreationSkill;
    expect(content).toContain(
      'find it in one `platform.core.list_indices` call with a broad pattern around the topic (e.g. `*log*`, not `logs-*`)'
    );
    expect(content).toContain('Do not query the data before generating');
    expect(content).not.toContain('optionally probe with');
  });

  it('inlines FDS detection guidance with correct VFS paths for read_file', () => {
    expect(visualizationCreationSkill.content).toContain('ES|QL Data Federation (FDS) datasets');
    expect(visualizationCreationSkill.content).toContain(
      '/skills/platform/visualization/visualization-creation/fds/fds-dataset-discovery.md'
    );
    expect(visualizationCreationSkill.content).toContain(
      '/skills/platform/visualization/visualization-creation/fds/fds-esql-recipes.md'
    );
  });

  it('delegates FDS format knowledge to product_documentation', () => {
    expect(visualizationCreationSkill.content).toContain('platform.core.product_documentation');
    expect(visualizationCreationSkill.content).toContain('file formats schema inference');
  });

  it('provides FDS visualization-specific overrides', () => {
    expect(visualizationCreationSkill.content).toContain('FDS overrides for standalone charts');
    expect(visualizationCreationSkill.content).toContain('Write `target.esql` yourself');
    expect(visualizationCreationSkill.content).toContain('DATE_TRUNC');
  });

  it('includes FDS referenced content for dataset discovery and recipes', () => {
    const fdsRefs = visualizationCreationSkill.referencedContent?.filter(
      ({ relativePath }) => relativePath === './fds'
    );
    expect(fdsRefs?.map(({ name }) => name)).toEqual(['fds-dataset-discovery', 'fds-esql-recipes']);
  });

  it('registers execute_workflow for FDS dataset definition', () => {
    const registryTools = visualizationCreationSkill.getRegistryTools?.();
    expect(registryTools).toContain(platformCoreTools.executeWorkflow);
  });

  it('computes FDS VFS paths correctly for any basePath prefix', () => {
    const withPrefix = getFdsDetectionGuidance({
      basePath: 'skills/platform/visualization',
      skillName: 'visualization-creation',
    });
    expect(withPrefix).toContain(
      '/skills/platform/visualization/visualization-creation/fds/fds-dataset-discovery.md'
    );
    expect(withPrefix).toContain(
      '/skills/platform/visualization/visualization-creation/fds/fds-esql-recipes.md'
    );

    const withoutPrefix = getFdsDetectionGuidance({
      basePath: 'observability/custom',
      skillName: 'my-viz',
    });
    expect(withoutPrefix).toContain(
      '/skills/observability/custom/my-viz/fds/fds-dataset-discovery.md'
    );
    expect(withoutPrefix).toContain('/skills/observability/custom/my-viz/fds/fds-esql-recipes.md');
  });

  it('hands off to the FDS section instead of duplicating detection in data discovery', () => {
    expect(visualizationCreationSkill.content).toContain(
      'follow the "ES|QL Data Federation" section below instead of calling `platform.core.get_index_mapping`'
    );
    expect(visualizationCreationSkill.content).not.toContain(
      'backed by files in object storage. Follow the FDS workflow described below'
    );
  });

  it('bundles non-empty content in every FDS referenced content entry', () => {
    const fdsRefs = visualizationCreationSkill.referencedContent?.filter(
      ({ relativePath }) => relativePath === './fds'
    );
    expect(fdsRefs).toBeDefined();
    for (const ref of fdsRefs!) {
      expect(ref.content.length).toBeGreaterThan(0);
      expect(ref.content).toContain('FROM <dataset>');
    }
  });

  it('states BUCKET fails on the visualization path', () => {
    expect(visualizationCreationSkill.content).toContain(
      'BUCKET()` fails in `create_visualization`'
    );
    expect(visualizationCreationSkill.content).not.toContain('BUCKET()` works on this path');
  });
});
