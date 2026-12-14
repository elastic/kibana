/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { internalTools, platformCoreTools } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import { createDashboardsSkill } from './dashboards_skill';
import { ENHANCE_GUIDANCE_PATH } from './generation_guidance/enhance_guidance';
import { registerSkills } from './register_skills';

const skill = createDashboardsSkill({ getDashboardValidator: jest.fn() });

const enhanceGuidance = (): string => {
  const reference = skill.referencedContent?.find((item) => item.name === 'enhance');
  if (!reference) {
    throw new Error('dashboards skill is missing enhance referenced content');
  }
  return reference.content;
};

describe('registerSkills', () => {
  it('registers the dashboards skill', async () => {
    const register = jest.fn();
    const agentBuilder = {
      skills: { register },
    } as unknown as AgentBuilderPluginSetup;

    registerSkills(agentBuilder, { getDashboardValidator: jest.fn() });

    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ id: 'dashboards' }));
  });

  it('includes SML discovery instructions in the skill content', () => {
    expect(skill.content).toContain('platform.core.sml_search');
    expect(skill.content).toContain('platform.core.sml_attach');
  });

  it('passes the dashboard attachment id as dashboardId', () => {
    expect(skill.content).toContain('`dashboardId` accepts dashboard attachment ids');
    expect(skill.content).toContain('pass the returned `data.attachment_id` as `dashboardId`');
  });

  it('finds unnamed data in one broad index search without probing it', () => {
    expect(skill.content).toContain(
      'find it in one `platform.core.list_indices` call with a broad pattern around the topic (e.g. `*log*`, not `logs-*`)'
    );
    expect(skill.content).toContain('Do not query the data before generating');
  });

  it('treats by-reference panels as unknown content that can only be rearranged', () => {
    expect(skill.content).toContain('by-reference panels (');
    expect(skill.content).toContain('do not look it up with any tool or API');
    expect(enhanceGuidance()).toContain('keep by-reference panels');
  });

  it('inlines the dashboard design guidance directly in the skill body', () => {
    expect(skill.content).toContain('Dashboard Composition Guidelines');
    expect(skill.content).toContain('Panel Layout');
    expect(skill.content).toContain('show avg/min/max in the legend');
    expect(skill.content).toContain('at least one and at most two of those primary time-series XY');
  });

  it('keeps the dashboard settings in both enhance modes unless the user asks', () => {
    expect(enhanceGuidance()).toContain(
      'Neither mode changes the dashboard settings (`options`, `esql_approximation`) unless the user asks.'
    );
  });

  it('publishes a config reference per ML panel type and points the skill at each one', () => {
    const panelConfigs = skill.referencedContent?.filter(
      ({ relativePath }) => relativePath === './panel_configs'
    );

    expect(panelConfigs?.map(({ name }) => name)).toEqual([
      'ml_anomaly_charts',
      'ml_anomaly_swimlane',
      'ml_single_metric_viewer',
    ]);
    panelConfigs?.forEach(({ name }) => {
      expect(skill.content).toContain(
        `/skills/platform/dashboard/dashboards/panel_configs/${name}.md`
      );
    });
  });

  it('loads the enhance workflow from referenced content', () => {
    expect(skill.content).toContain(ENHANCE_GUIDANCE_PATH);
    expect(skill.content).toContain('read_file');
    expect(skill.content).toContain('Do not enhance without reading it');
    expect(skill.content).not.toContain('How would you like to enhance this dashboard?');
    expect(skill.referencedContent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'enhance',
          relativePath: '.',
          content: expect.stringContaining('Improving an Existing Dashboard (Enhance)'),
        }),
      ])
    );
  });

  it('delegates enhance presentation defaults to the chart author', () => {
    const guidance = enhanceGuidance();
    expect(guidance).toContain('applyChartRules: true');
    expect(guidance).toContain('for every existing ES|QL Lens panel');
    expect(guidance).toContain('preserveESQL: true');
    expect(guidance).toContain(
      'omit `preserveESQL` and describe only that change alongside the enhancement request'
    );
    // Lens mechanics stay with the chart author.
    expect(skill.content).not.toContain('apply_color_to');
    expect(guidance).not.toContain('apply_color_to');
    expect(skill.content).not.toContain('CHART RULES FOR');
    expect(guidance).not.toContain('CHART RULES FOR');
  });

  it('assesses the dashboard and asks which enhance mode to apply', () => {
    const guidance = enhanceGuidance();
    expect(guidance).toContain(
      `Call \`${platformCoreTools.getIndexMapping}\` once per distinct index pattern`
    );
    expect(guidance).toContain('Do not run queries by default');
    expect(guidance).toContain(`call \`${internalTools.askUserQuestion}\` on its own`);
    expect(guidance).toContain('"How would you like to enhance this dashboard?"');
    expect(guidance).toContain('"Appearance and content" and "Appearance only"');
    expect(guidance).toContain('Ask even when you found no gaps');
    expect(guidance).toContain('Content mode is the default');
    expect(guidance).toContain('If the request already says what to change, do not call');
  });

  it('separates appearance-only and content enhance modes', () => {
    const guidance = enhanceGuidance();
    expect(guidance).toContain('**Appearance mode.** Keep every chart panel ID');
    expect(guidance).toContain('Markdown panels may be rewritten or removed.');
    expect(guidance).toContain(
      'Do not add, remove, or recreate other panels, add controls, or change queries'
    );
    expect(guidance).toContain(
      "Skip this step when the user's message already asks for appearance only"
    );
    expect(guidance).toContain('**Content mode.** Do everything appearance mode does');
    expect(guidance).toContain('Remove panels that meet the removal criteria with `remove`');
    expect(guidance).toContain(
      'replace non-ES|QL panels with new ES|QL Lens panels without asking again'
    );
    expect(guidance).toContain('Keep the existing time range');
    expect(guidance).toContain('In content mode, confirm the resulting panel set');
  });

  it('inlines chart-type selection in the skill body so the dashboard agent sees it', () => {
    expect(skill.content).toContain('Chart Type Guidance');
    expect(skill.content).toContain('Available chart types');
    expect(skill.content).toContain('- region_map:');
    expect(skill.content).toContain('only when the terms are short strings');
  });

  it('inlines a short external dataset detection pointer, not the full guidance', () => {
    expect(skill.content).toContain('ES|QL Data Federation — external datasets');
    expect(skill.content).toContain(
      'Read the `fds-dataset-discovery` reference before doing anything else'
    );
    // The full VFS paths and overrides should NOT be inlined
    expect(skill.content).not.toContain('/skills/platform/dashboard/dashboards/fds/');
    expect(skill.content).not.toContain('ES|QL Data Federation — dashboard overrides');
  });

  it('delegates external dataset format knowledge to product_documentation in referenced content', () => {
    const discoveryRef = skill.referencedContent?.find(
      ({ name }) => name === 'fds-dataset-discovery'
    );
    expect(discoveryRef).toBeDefined();
    expect(discoveryRef!.content).toContain('product_documentation');
    expect(discoveryRef!.content).toContain('file formats schema inference');
  });

  it('makes the partition-column rule conditional on partition_spec', () => {
    const discoveryRef = skill.referencedContent?.find(
      ({ name }) => name === 'fds-dataset-discovery'
    );
    expect(discoveryRef).toBeDefined();
    expect(discoveryRef!.content).toContain('partition_spec');
    expect(discoveryRef!.content).not.toContain(
      'Do not filter on partition columns. Pruning comes from `@timestamp`.'
    );
  });

  it('provides external dataset dashboard-specific overrides as referenced content', () => {
    const overridesRef = skill.referencedContent?.find(
      ({ name }) => name === 'fds-dashboard-overrides'
    );
    expect(overridesRef).toBeDefined();
    expect(overridesRef!.content).toContain('ES|QL Data Federation — dashboard overrides');
    expect(overridesRef!.content).not.toContain('Do not add controls');
    expect(overridesRef!.content).toContain('collapsed: true');
  });

  it('includes the three external dataset referenced content entries', () => {
    const fdsRefs = skill.referencedContent?.filter(({ relativePath }) => relativePath === './fds');
    expect(fdsRefs?.map(({ name }) => name)).toEqual([
      'fds-dataset-discovery',
      'fds-esql-recipes',
      'fds-dashboard-overrides',
    ]);
  });

  it('registers execute_esql for external dataset sampling', () => {
    const registryTools = skill.getRegistryTools?.();
    expect(registryTools).toContain(platformCoreTools.executeEsql);
    expect(registryTools).not.toContain(platformCoreTools.executeWorkflow);
  });

  it('hands off to the Data Federation section instead of duplicating detection in data discovery', () => {
    expect(skill.content).toContain(
      'follow the "ES|QL Data Federation" section below instead of calling `platform.core.get_index_mapping`'
    );
  });

  it('bundles non-empty content in every external dataset referenced content entry', () => {
    const fdsRefs = skill.referencedContent?.filter(({ relativePath }) => relativePath === './fds');
    expect(fdsRefs).toBeDefined();
    for (const ref of fdsRefs!) {
      expect(ref.content.length).toBeGreaterThan(0);
    }
  });

  it('states BUCKET works in the dashboard overrides reference', () => {
    const overridesRef = skill.referencedContent?.find(
      ({ name }) => name === 'fds-dashboard-overrides'
    );
    expect(overridesRef).toBeDefined();
    expect(overridesRef!.content).toContain('BUCKET()` works on this path');
    expect(overridesRef!.content).not.toContain('BUCKET()` fails');
  });
});
