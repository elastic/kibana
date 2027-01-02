/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { appContextService } from './app_context';

describe('appContextService', () => {
  it('throws when the cloud IaC provisioner start contract is not set', () => {
    expect(() => appContextService.getCloudIacProvisioner()).toThrow(
      'cloudIacProvisioner not set.'
    );
  });
});
