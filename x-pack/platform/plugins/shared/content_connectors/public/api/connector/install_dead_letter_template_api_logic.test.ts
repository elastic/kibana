/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core/public/mocks';

import { nextTick } from '@kbn/test-jest-helpers';

import { installDeadLetterTemplate } from './install_dead_letter_template_api_logic';

describe('InstallDeadLetterTemplateApiLogic', () => {
  const http = httpServiceMock.createSetupContract();

  it('asks the server to install the template of the connector', async () => {
    const response = { installed: true, templateName: 'connectors-dlq-content-orders-dlq' };
    http.post.mockResolvedValue(response);

    const result = installDeadLetterTemplate({ connectorId: 'connectorId', http });
    await nextTick();

    expect(http.post).toHaveBeenCalledWith(
      '/internal/content_connectors/connectors/connectorId/dead_letter_template'
    );
    await expect(result).resolves.toEqual(response);
  });
});
