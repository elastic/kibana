/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { isSeq, parseDocument } from 'yaml';
import { getStepNodesWithType } from '@kbn/workflows-yaml';

export const isSectionOnlyProposal = (
  beforeYaml: string,
  afterYaml: string,
  sectionName: string
): boolean => {
  const before = parseDocument(beforeYaml);
  const after = parseDocument(afterYaml);
  if (before.errors.length || after.errors.length) return false;

  const findSection = (doc: typeof before) =>
    getStepNodesWithType(doc).find(
      (node) => node.get('name') === sectionName && node.get('type') === 'section'
    );
  const beforeSection = findSection(before);
  const afterSection = findSection(after);
  if (!beforeSection || !afterSection) return false;

  const afterSteps = afterSection.get('steps', true);
  if (!isSeq(afterSteps) || afterSteps.items.length === 0) return false;

  const beforeSteps = beforeSection.get('steps', true);
  try {
    if (isEqual(isSeq(beforeSteps) ? beforeSteps.toJSON() : undefined, afterSteps.toJSON()))
      return false;

    beforeSection.delete('steps');
    afterSection.delete('steps');
    return isEqual(before.toJS(), after.toJS());
  } catch {
    return false;
  }
};
