/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { JsonTab } from './json_tab';

const renderTab = (profile: unknown) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <JsonTab profile={profile} />
      </I18nProvider>
    </EuiProvider>
  );

describe('JsonTab', () => {
  it('shows the profile as readable JSON, with its nesting', () => {
    renderTab({ query: { took_millis: 5 }, drivers: [{ description: 'data' }] });

    const text = screen.getByTestId('esqlQueryProfileJsonCode').textContent ?? '';
    expect(text).toContain('"took_millis": 5');
    expect(text).toContain('"description": "data"');
    // Indented, not on one line.
    expect(text.split('\n').length).toBeGreaterThan(5);
  });

  it('says what it does not hold, and what it can, so that the user checks it before sharing', () => {
    renderTab({});

    const description = screen.getByText(/rows of the result are not part of it/);
    expect(description).toHaveTextContent('parts of your query and node names');
    expect(description).toHaveTextContent('check it before you share it');
  });
});
