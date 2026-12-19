/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import Path from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { ENTITY_RELATIONSHIP_WORKFLOW_CONFIGS } from '../../managed/definitions/entity_relationships/configs';
import { buildRelationshipWorkflowYaml } from '../../managed/definitions/entity_relationships/generator/build_relationship_workflow_yaml';

const OUTPUT_DIRECTORY = Path.join(
  REPO_ROOT,
  'src/platform/packages/shared/kbn-workflows/managed/definitions/entity_relationships'
);

/** Writes the YAML file of every entity relationship workflow from its config. */
export const run = (): void => {
  for (const config of ENTITY_RELATIONSHIP_WORKFLOW_CONFIGS) {
    const file = Path.join(OUTPUT_DIRECTORY, `${config.key}.yaml`);
    fs.writeFileSync(file, buildRelationshipWorkflowYaml(config));
    console.log(`Wrote ${Path.relative(REPO_ROOT, file)}`);
  }
};
