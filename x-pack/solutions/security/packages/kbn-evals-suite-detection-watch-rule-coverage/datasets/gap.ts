/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoverageIndicator } from '../src/types';

/** Builds an indicator in the shape the hunt producer writes. */
export const gap = ({
  title,
  threat,
  techniques,
  dataSources,
  severity,
  excerpt,
}: {
  title: string;
  threat: string;
  techniques: Array<{ id: string; name: string }>;
  dataSources: string[];
  severity: string;
  excerpt?: string;
}): CoverageIndicator => {
  const summary = title.replace(/^.*?\(T[\d.]+\): /, '');
  return {
    type: 'security.coverage',
    title,
    description: `${summary}. Coverage review needed: which existing detection rule addresses this threat? ES|QL not executed.`,
    content: [
      `Threat:\n${threat}`,
      `Techniques: ${techniques.map(({ id, name }) => `${id} ${name}`).join('; ')}`,
      `Data sources: ${dataSources.join(', ')}`,
      `Severity: ${severity}`,
      'ES|QL: not executed',
      ...(excerpt ? [`Report excerpt:\n"${excerpt}"`] : []),
    ].join('\n\n'),
    tags: ['consumer:detection', 'status:pending', 'watch:hunt'],
    attributes: {
      technique: techniques[0].id,
      all_techniques: techniques.map(({ id }) => id),
      severity,
      data_sources: dataSources,
      esql_status: 'not_executed',
    },
    references: dataSources.map((dataSource) => ({
      uri: `index://${dataSource}`,
      relation: 'derived_from',
      description: 'Data source named by the gap',
    })),
  };
};
