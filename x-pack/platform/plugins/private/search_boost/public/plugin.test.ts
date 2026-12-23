/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { CloudSetup } from '@kbn/cloud-plugin/public';
import type { ManagementSetup } from '@kbn/management-plugin/public';
import { SearchBoostPlugin } from './plugin';

const setup = (projectType?: string) => {
  const registerApp = jest.fn();
  const management = {
    sections: { section: { data: { registerApp } } },
  } as unknown as ManagementSetup;
  const cloud = { serverless: { projectType } } as unknown as CloudSetup;
  new SearchBoostPlugin().setup(coreMock.createSetup(), { management, cloud });
  return { registerApp };
};

describe('SearchBoostPlugin setup', () => {
  it('registers the management app in Vector DB projects', () => {
    const { registerApp } = setup('vectordb');

    expect(registerApp).toHaveBeenCalledWith(expect.objectContaining({ id: 'search_boost' }));
  });

  it.each(['search', 'observability', 'security', undefined])(
    'registers no app in %s projects',
    (projectType) => {
      const { registerApp } = setup(projectType);

      expect(registerApp).not.toHaveBeenCalled();
    }
  );
});
