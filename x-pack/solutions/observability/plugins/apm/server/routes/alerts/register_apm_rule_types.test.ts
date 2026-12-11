/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apmRuleTypeAlertFieldMap } from './register_apm_rule_types';
import { SERVICE_GROUP_SUPPORTED_FIELDS } from '../../../common/service_groups';

describe('apmRuleTypeAlertFieldMap', () => {
  it.each(['labels', 'resource.attributes'])(
    'maps %s as a dynamic object so service group filters can be applied to alerts',
    (field) => {
      expect(apmRuleTypeAlertFieldMap).toHaveProperty([field], {
        type: 'object',
        dynamic: true,
        required: false,
      });
    }
  );

  it('maps every field supported by service groups', () => {
    const mappedFields = Object.keys(apmRuleTypeAlertFieldMap);
    SERVICE_GROUP_SUPPORTED_FIELDS.forEach((field) => {
      expect(mappedFields).toContain(field);
    });
  });
});
