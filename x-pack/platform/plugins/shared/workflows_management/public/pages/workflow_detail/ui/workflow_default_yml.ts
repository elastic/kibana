/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const visualDefaultYaml = (owner: boolean) => `name: New workflow
enabled: false
description: This is a new workflow
${owner ? 'settings:\n  run_as: owner\n' : ''}triggers: []
steps: []
`;

const yamlEditorSeedYaml = (owner: boolean) => `name: New workflow
enabled: false
description: This is a new workflow
${owner ? 'settings:\n  run_as: owner\n' : ''}triggers:
  - type: manual
    inputs:
      - name: message
        type: string
        default: "hello world"

steps:
  - name: hello_world_step
    type: console
    with:
      message: "{{ inputs.message }}"
`;

/** Seed YAML for `/create` — empty structure for the visual builder canvas. */
export const workflowDefaultYaml = visualDefaultYaml(false);
export const workflowOwnerDefaultYaml = visualDefaultYaml(true);

/** Hello-world sample that seeds `/create` when the visual editor is off. */
export const workflowYamlEditorSeedYaml = yamlEditorSeedYaml(false);
export const workflowOwnerYaml = yamlEditorSeedYaml(true);
