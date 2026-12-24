/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Step } from '@kbn/workflows';

const asText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

// Not translated: the agent and its skills work in English. The button label is.
/**
 * Builds the agent request to fill an empty section from its description, or from `description`
 * when one is given: a prompt the user typed for a section that has none, or whose is not wanted.
 */
export const buildSectionAiPrompt = (section: Step, description?: string): string => {
  const title = asText((section as { title?: unknown }).title);
  const intent = asText(description) ?? asText((section as { description?: unknown }).description);
  return [
    `In the attached workflow, the step "${section.name}" is a section: a container step that groups other steps, and it is empty. Fill it with the steps that do what its description says.`,
    [
      `Section: ${section.name}`,
      ...(title ? [`Title: ${title}`] : []),
      ...(intent ? [`Description: ${intent}`] : []),
    ].join('\n'),
    [
      'A section has this shape, and the steps you add go in its `steps` list:',
      `- name: ${section.name}`,
      '  type: section',
      '  steps:',
      '    - name: <first step you add>',
      '      type: <its step type>',
    ].join('\n'),
    [
      '- Keep `type: section` on this step. Do not rename it, retype it or change its title or description.',
      "- Add the steps only inside this section's `steps` list, and leave every other part of the workflow unchanged, triggers included.",
      `- To make this edit, call \`modify_step_property\` with stepName "${section.name}", property "steps", and the full array of new step definitions as value.`,
      '- Sections cannot be nested, so do not add a `type: section` step inside it.',
      '- Verify the workflow is valid, then give a concise summary of the steps you added.',
    ].join('\n'),
  ].join('\n\n');
};
