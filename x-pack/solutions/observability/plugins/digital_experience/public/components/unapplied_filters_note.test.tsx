/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { UnappliedFiltersNote } from './unapplied_filters_note';

const renderNote = (filters: React.ComponentProps<typeof UnappliedFiltersNote>['filters']) =>
  render(
    <I18nProvider>
      <UnappliedFiltersNote
        tab="Errors"
        filters={filters}
        appliedFilters={['browser']}
        reason="they carry no URL."
        data-test-subj="note"
      />
    </I18nProvider>
  );

describe('UnappliedFiltersNote', () => {
  it('names the selected filters the tab does not apply, and why', () => {
    renderNote({
      browser: [{ value: 'Chrome', exclude: false }],
      pageContains: [{ value: '/cart', exclude: false }],
    });

    expect(screen.getByTestId('note')).toHaveTextContent(
      'URL contains is not applied to Errors: they carry no URL.'
    );
  });

  it('lists several filters', () => {
    renderNote({
      device: [{ value: 'Mobile', exclude: false }],
      pageUrl: [{ value: '/cart', exclude: false }],
    });

    expect(screen.getByTestId('note')).toHaveTextContent(/are not applied to Errors/);
  });

  it('says nothing when every selected filter applies, or one has no values', () => {
    const { container } = renderNote({
      browser: [{ value: 'Chrome', exclude: false }],
      pageUrl: [],
    });

    expect(container).toBeEmptyDOMElement();
  });
});
