/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { EdgesTable } from './edges_table';

describe('EdgesTable', () => {
  it('shows each edge its own visit and reinforced counts, and zero when it has none', () => {
    render(
      <I18nProvider>
        <EdgesTable
          edges={[
            { source_node_id: 'S', target_node_id: 'D', condition: 'slow' },
            { source_node_id: 'S', target_node_id: 'D', condition: 'errors' },
          ]}
          counts={{
            nodes: [],
            edges: [
              {
                source_node_id: 'S',
                target_node_id: 'D',
                condition: 'errors',
                visit_count: 3,
                reinforced_count: 1.5,
              },
            ],
          }}
        />
      </I18nProvider>
    );

    const [, slowRow, errorsRow] = within(
      screen.getByTestId('nightshiftDecisionTreeEdgesTable')
    ).getAllByRole('row');
    expect(slowRow).toHaveTextContent(/slow.*0.*0/);
    expect(errorsRow).toHaveTextContent(/errors.*3.*1\.5/);
  });
});
