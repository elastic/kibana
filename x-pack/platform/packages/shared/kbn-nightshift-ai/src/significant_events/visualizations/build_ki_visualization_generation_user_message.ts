/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The first message of a KI visualization generation run. Unlike query generation it carries no
 * existing KIs: each run produces the source's whole set of charts, which replaces the previous one.
 */
export function buildKIVisualizationGenerationUserMessage(target: {
  slug: string;
  description?: string;
}): string {
  const parts = [`\`slug\`: ${target.slug}`];
  if (target.description) {
    parts.push(`\`target_description\`: ${target.description}`);
  }
  return parts.join('\n\n');
}
