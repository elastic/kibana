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
  alert: 'bell',
  runbook: 'documentation',
  query: 'console',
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
      alert: vis.euiColorVis6,
      runbook: vis.euiColorVis3,
      query: vis.euiColorVis2,
      dashboard: vis.euiColorVis4,
      postmortem: vis.euiColorVis9,
      topic: vis.euiColorVis5,
      integration: vis.euiColorVis7,
      glossary: vis.euiColorVis8,
      ontology: vis.euiColorVis8,
    }),
    [vis]
  );
};
