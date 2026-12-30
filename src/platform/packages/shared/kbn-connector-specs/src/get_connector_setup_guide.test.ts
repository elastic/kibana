/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getConnectorSetupGuide } from './get_connector_setup_guide';

describe('getConnectorSetupGuide', () => {
  it('returns the setup guide of External Elasticsearch', () => {
    const guide = getConnectorSetupGuide('.elasticsearch');

    expect(guide?.buttonLabel).toBe('How to create an API key');
    expect(guide?.title).toBe('Create an Elasticsearch API key');
    expect(guide?.content).toContain('```json\nPOST /_security/api_key\n');
  });

  it('returns undefined for a spec without a setup guide', () => {
    expect(getConnectorSetupGuide('.github')).toBeUndefined();
  });

  it('returns undefined for an unknown type', () => {
    expect(getConnectorSetupGuide('.not-a-spec')).toBeUndefined();
  });
});
