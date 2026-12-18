/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAgentConfigurationEtag } from './get_agent_configuration_etag';

describe('getAgentConfigurationEtag', () => {
  it('returns a fixed SHA-256 ETag', () => {
    expect(
      getAgentConfigurationEtag({
        agent_name: 'java',
        service: { name: 'opbeans-java', environment: 'production' },
        settings: { transaction_sample_rate: '0.1', capture_body: 'all' },
      })
    ).toBe('efd57d876dbfa7f7982a60b141076712789abda40e1739f8386ab36e1db94608');
  });

  it('does not depend on the order of the keys', () => {
    expect(
      getAgentConfigurationEtag({
        settings: { capture_body: 'all', transaction_sample_rate: '0.1' },
        service: { environment: 'production', name: 'opbeans-java' },
        agent_name: 'java',
      })
    ).toBe('efd57d876dbfa7f7982a60b141076712789abda40e1739f8386ab36e1db94608');
  });

  it('changes when a setting changes', () => {
    const service = { name: 'opbeans-java', environment: 'production' };

    expect(
      getAgentConfigurationEtag({ service, settings: { transaction_sample_rate: '0.1' } })
    ).not.toBe(
      getAgentConfigurationEtag({ service, settings: { transaction_sample_rate: '0.2' } })
    );
  });
});
