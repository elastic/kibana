/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeRegExp } from 'lodash';
import { getManagedWorkflowDefinition } from '@kbn/workflows/managed';
import {
  ENTITY_LATEST,
  getEntitiesAlias,
  getLatestEntityIndexPattern,
  getLegacySecurityLatestEntityIndexPattern,
} from '../../../common';
import { ENTITY_RELATIONSHIP_WORKFLOW_IDS } from './install_relationship_workflows';
import {
  ENTITY_STORE_MAINTAINERS_ROLE,
  getMaintainersRoleName,
} from './maintainers_service_account';

const SPACE_TAG = '{{ workflow.spaceId }}';

const matches = (pattern: string, name: string): boolean =>
  new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`).test(name);

/** The index name patterns the role grants every one of `privileges` on. */
const getGrantedPatterns = (privileges: string[]): string[] =>
  (ENTITY_STORE_MAINTAINERS_ROLE.indices ?? [])
    .filter((grant) => privileges.every((privilege) => grant.privileges.includes(privilege)))
    .flatMap(({ names }) => names);

const renderWorkflow = (definitionId: string): string => {
  const definition = getManagedWorkflowDefinition(definitionId);
  if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
    throw new Error(`Workflow "${definitionId}" is not bound to a service account`);
  }
  return definition.yamlTemplate({ serviceAccountId: 'kibana/entity_store_maintainers' });
};

describe('entity maintainers service account role', () => {
  it('is a predefined role on Serverless and is named like the account on stateful', () => {
    expect(getMaintainersRoleName({ isServerless: false })).toBe('entity_store_maintainers');
    expect(getMaintainersRoleName({ isServerless: true })).toBe('_entity_store_maintainers');
  });

  it.each(ENTITY_RELATIONSHIP_WORKFLOW_IDS)('can read the indices that %s queries', (id) => {
    const readable = getGrantedPatterns(['read']);
    // A workflow reads a data stream of its integration or the latest entities of the space.
    const queried = Array.from(
      renderWorkflow(id).matchAll(/(?:logs-[\w.]+|entities-latest)-\{\{ workflow\.spaceId \}\}/g),
      ([index]) => index.replace(SPACE_TAG, 'my-space')
    );

    expect(queried.length).toBeGreaterThan(0);
    for (const index of queried) {
      expect({ index, readable: readable.some((pattern) => matches(pattern, index)) }).toEqual({
        index,
        readable: true,
      });
    }
  });

  it.each(ENTITY_RELATIONSHIP_WORKFLOW_IDS)('can run the steps that %s uses', (id) => {
    const yaml = renderWorkflow(id);
    const { cluster = [], applications = [] } = ENTITY_STORE_MAINTAINERS_ROLE;
    const kibanaPrivileges = applications.flatMap(({ privileges }) => privileges);
    // What a step needs of the identity it runs as, beyond the indices it is given.
    const stepRequirements = [
      {
        step: 'entityStore.updateRelationships',
        granted: kibanaPrivileges.includes('feature_siemV5.read'),
      },
      {
        step: 'entityStore.clearRelationships',
        granted: kibanaPrivileges.includes('feature_siemV5.read') && cluster.includes('monitor'),
      },
      {
        step: 'workflow.getLastRun',
        granted: kibanaPrivileges.includes('feature_workflowsManagement.read'),
      },
    ];

    const used = stepRequirements.filter(({ step }) => yaml.includes(`type: ${step}`));

    expect(used.map(({ step }) => step)).toContain('entityStore.updateRelationships');
    expect(used.filter(({ granted }) => !granted)).toEqual([]);
  });

  it('can read and write the latest entities of a space, by alias and by index', () => {
    const writable = getGrantedPatterns(['read', 'write']);

    for (const index of [
      getEntitiesAlias(ENTITY_LATEST, 'my-space'),
      getLatestEntityIndexPattern('my-space'),
      getLegacySecurityLatestEntityIndexPattern('my-space'),
    ]) {
      expect({ index, writable: writable.some((pattern) => matches(pattern, index)) }).toEqual({
        index,
        writable: true,
      });
    }
  });
});
