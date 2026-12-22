/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { sloDefinitionResponseSchema } from '@kbn/slo-schema';
import { SLONotFound } from '../../errors';
import { createSLO } from '../../services/fixtures/slo';
import { escapeMarkdown, getSloConfirmationLabel } from './confirmation_text';
import { createSloClientMock, createSloToolDeps } from './test_helpers';

describe('escapeMarkdown', () => {
  it('escapes links and images so they render as text', () => {
    expect(escapeMarkdown('[click](https://example.com) ![x](y.png)')).toBe(
      '\\[click\\]\\(https://example\\.com\\) \\!\\[x\\]\\(y\\.png\\)'
    );
  });

  it('keeps comparison operators readable and shows HTML tags as text', () => {
    expect(escapeMarkdown('latency < 300ms, foo=bar & <b>x</b>')).toBe(
      'latency &lt; 300ms, foo=bar &amp; &lt;b\\>x&lt;/b\\>'
    );
  });

  it('returns an empty string for a missing value', () => {
    expect(escapeMarkdown(undefined)).toBe('');
  });
});

describe('getSloConfirmationLabel', () => {
  it('names the SLO by its escaped name and id', async () => {
    const sloClient = createSloClientMock();
    sloClient.getDefinition.mockResolvedValue(
      sloDefinitionResponseSchema.encode(createSLO({ id: 'checkout', name: '**Checkout**' }))
    );

    await expect(
      getSloConfirmationLabel(
        createSloToolDeps(sloClient),
        httpServerMock.createKibanaRequest(),
        'checkout'
      )
    ).resolves.toBe('"\\*\\*Checkout\\*\\*" (checkout)');
    expect(sloClient.getDefinition).toHaveBeenCalledWith('checkout');
  });

  it('falls back to the id when the SLO cannot be read', async () => {
    const sloClient = createSloClientMock();
    sloClient.getDefinition.mockRejectedValue(new SLONotFound('SLO [my-slo] not found'));

    await expect(
      getSloConfirmationLabel(
        createSloToolDeps(sloClient),
        httpServerMock.createKibanaRequest(),
        'my-slo'
      )
    ).resolves.toBe('"my\\-slo"');
  });
});
