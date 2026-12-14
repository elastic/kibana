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

  it('finds unnamed data in one broad index search without probing it', () => {
    const { content } = visualizationCreationSkill;
    expect(content).toContain(
      'find it in one `platform.core.list_indices` call with a broad pattern around the topic (e.g. `*log*`, not `logs-*`)'
    );
    expect(content).toContain('Do not query the data before generating');
    expect(content).not.toContain('optionally probe with');
  });

  it('inlines a short external dataset detection pointer, not the full guidance', () => {
    expect(visualizationCreationSkill.content).toContain(
      'ES|QL Data Federation — external datasets'
    );
    expect(visualizationCreationSkill.content).toContain(
      'Read the `fds-dataset-discovery` reference before doing anything else'
    );
    // The full VFS paths and overrides should NOT be inlined
    expect(visualizationCreationSkill.content).not.toContain(
      '/skills/platform/visualization/visualization-creation/fds/'
    );
    expect(visualizationCreationSkill.content).not.toContain('Write `target.esql` yourself');
  });

  it('delegates external dataset format knowledge to product_documentation in referenced content', () => {
    const discoveryRef = visualizationCreationSkill.referencedContent?.find(
      ({ name }) => name === 'fds-dataset-discovery'
    );
    expect(discoveryRef).toBeDefined();
    expect(discoveryRef!.content).toContain('product_documentation');
    expect(discoveryRef!.content).toContain('file formats schema inference');
  });

  it('makes the partition-column rule conditional on partition_spec', () => {
    const discoveryRef = visualizationCreationSkill.referencedContent?.find(
      ({ name }) => name === 'fds-dataset-discovery'
    );
    expect(discoveryRef).toBeDefined();
    expect(discoveryRef!.content).toContain('partition_spec');
    expect(discoveryRef!.content).not.toContain(
      'Do not filter on partition columns. Pruning comes from `@timestamp`.'
    );
  });

  it('provides external dataset visualization-specific overrides as referenced content', () => {
    const overridesRef = visualizationCreationSkill.referencedContent?.find(
      ({ name }) => name === 'fds-visualization-overrides'
    );
    expect(overridesRef).toBeDefined();
    expect(overridesRef!.content).toContain('ES|QL Data Federation — standalone chart overrides');
    expect(overridesRef!.content).toContain('`target.esql` from `platform.core.generate_esql`');
    expect(overridesRef!.content).toContain('DATE_TRUNC');
  });

  it('includes the three external dataset referenced content entries', () => {
    const fdsRefs = visualizationCreationSkill.referencedContent?.filter(
      ({ relativePath }) => relativePath === './fds'
    );
    expect(fdsRefs?.map(({ name }) => name)).toEqual([
      'fds-dataset-discovery',
      'fds-esql-recipes',
      'fds-visualization-overrides',
    ]);
  });

  it('no longer registers execute_workflow after DatasetInfo extension', () => {
    const registryTools = visualizationCreationSkill.getRegistryTools?.();
    expect(registryTools).not.toContain(platformCoreTools.executeWorkflow);
  });

  it('hands off to the Data Federation section instead of duplicating detection in data discovery', () => {
    expect(visualizationCreationSkill.content).toContain(
      'follow the "ES|QL Data Federation" section below instead of calling `platform.core.get_index_mapping`'
    );
  });

  it('bundles non-empty content in every external dataset referenced content entry', () => {
    const fdsRefs = visualizationCreationSkill.referencedContent?.filter(
      ({ relativePath }) => relativePath === './fds'
    );
    expect(fdsRefs).toBeDefined();
    for (const ref of fdsRefs!) {
      expect(ref.content.length).toBeGreaterThan(0);
    }
  });

  it('states BUCKET fails in the visualization overrides reference', () => {
    const overridesRef = visualizationCreationSkill.referencedContent?.find(
      ({ name }) => name === 'fds-visualization-overrides'
    );
    expect(overridesRef).toBeDefined();
    expect(overridesRef!.content).toContain('BUCKET()` fails in `create_visualization`');
    expect(overridesRef!.content).not.toContain('BUCKET()` works on this path');
  });
});
