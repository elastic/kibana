/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getIdentityFederationIntegrations, toRecordedIacTemplate } from './recorded_iac_template';

const guardDutyIntegrations = [
  { name: 'aws', policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }] },
];

describe('getIdentityFederationIntegrations', () => {
  it('is empty when no input is enabled, so no package without templates is checked', () => {
    expect(
      getIdentityFederationIntegrations('aws', [
        { type: 'httpjson', policy_template: 'guardduty', enabled: false, streams: [] },
      ])
    ).toEqual([]);
  });
});

describe('toRecordedIacTemplate', () => {
  it('tags the rendered template with the identity and integrations key it was launched for', () => {
    expect(
      toRecordedIacTemplate(
        {
          iac_key: 'sha256:updated-template',
          iac_blueprint_id: 'aws/workload_identity_federation',
          iac_blueprint_version: '1.4.0',
        },
        { cloudConnectorId: 'connector-1', integrations: guardDutyIntegrations }
      )
    ).toEqual({
      iac: {
        iac_key: 'sha256:updated-template',
        iac_blueprint_id: 'aws/workload_identity_federation',
        iac_blueprint_version: '1.4.0',
      },
      expected: {
        cloudConnectorId: 'connector-1',
        integrationsKey: JSON.stringify(guardDutyIntegrations),
      },
    });
  });

  it('uses the same integrations key the save computes for the saved inputs', () => {
    const recorded = toRecordedIacTemplate(
      { iac_key: 'sha256:updated-template' },
      {
        cloudConnectorId: 'connector-1',
        integrations: getIdentityFederationIntegrations('aws', [
          { type: 'httpjson', policy_template: 'guardduty', enabled: true, streams: [] },
        ]),
      }
    );

    expect(recorded.expected.integrationsKey).toBe(JSON.stringify(guardDutyIntegrations));
  });
});
