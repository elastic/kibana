/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';
import type { KnowledgeNodeKind } from './knowledge_graph';

export const KIND_ICONS: Record<KnowledgeNodeKind, string> = {
  team: 'users',
  service: 'apps',
  memory: 'database',
  decision_tree: 'branch',
  alert: 'bell',
  runbook: 'documentation',
  query: 'consoleApp',
  dashboard: 'dashboardApp',
  postmortem: 'document',
  topic: 'tag',
  integration: 'plugs',
  glossary: 'list',
  ontology: 'graphApp',
};

/** One colour per kind of knowledge, from the EUI visualisation palette. */
export const useKindColors = (): Record<KnowledgeNodeKind, string> => {
  const { euiTheme } = useEuiTheme();
  const vis = euiTheme.colors.vis;
  return useMemo(
    () => ({
      team: vis.euiColorVis1,
      service: vis.euiColorVis0,
      alert: vis.euiColorVis9,
      runbook: vis.euiColorVis3,
      query: vis.euiColorVis2,
      dashboard: vis.euiColorVis4,
      postmortem: vis.euiColorVis4,
      topic: vis.euiColorVis8,
      integration: vis.euiColorVis5,
      glossary: vis.euiColorVis8,
      ontology: vis.euiColorVis8,
      memory: vis.euiColorVis7,
      decision_tree: vis.euiColorVis6,
    }),
    [vis]
  );
};
