/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout/ui';
import type { AlertingApiServicesFixture } from '../../alerting_api_services';
import { buildCreateRuleData } from '../../builders';

/**
 * Creates a disabled rule. The header "Create rule" button only renders once the list has rules:
 * the empty state shows the create options inline instead of in the flyout.
 */
export const seedRule = async (
  apiServices: AlertingApiServicesFixture,
  name: string
): Promise<string> => {
  const id = randomUUID();
  const { items, errors } = await apiServices.alertingV2.rules.bulkCreate({
    items: [buildCreateRuleData({ id, enabled: false, metadata: { name: `${name} ${id}` } })],
  });
  expect(errors).toStrictEqual([]);
  expect(items).toHaveLength(1);
  return id;
};

/** Deletes a rule created with `seedRule`, ignoring rules that are already gone. */
export const deleteSeededRule = async (
  apiServices: AlertingApiServicesFixture,
  id: string
): Promise<void> => {
  const { errors } = await apiServices.alertingV2.rules.bulkDelete({ ids: [id] });
  expect(errors.filter(({ error }) => error.code !== 'RULE_NOT_FOUND')).toStrictEqual([]);
};
