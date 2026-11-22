/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type ConvertedDashboard, gridComposition } from '@kbn/isomer-lowering';

type Node = Record<string, unknown> & { type: string };

/**
 * A converted dashboard as the charts pack's `grid`. `valid` checks a panel's node alone, so one bad panel becomes
 * a placeholder rather than failing the whole dashboard; `href` is the dashboard in Kibana, which placeholders link.
 */
export const toDashboardComposition = (
  converted: ConvertedDashboard,
  { href, valid }: { href?: string; valid: (node: Node) => string | undefined }
) => {
  const {
    type,
    body: [grid],
  } = gridComposition({
    ...converted,
    panels: converted.panels.map(({ node, ...panel }) => {
      const invalid = node && valid(node as Node);
      return invalid
        ? { ...panel, outcome: { status: 'failed', reason: `invalid node (${invalid})` } }
        : { ...panel, ...(node ? { node } : {}) };
    }),
  });
  return {
    type,
    body: [
      {
        ...grid,
        panels: grid.panels.map((panel) =>
          href && panel.node.type === 'unsupported'
            ? { ...panel, node: { ...panel.node, link: { href, label: 'Open in Kibana' } } }
            : panel
        ),
      },
    ],
  };
};
