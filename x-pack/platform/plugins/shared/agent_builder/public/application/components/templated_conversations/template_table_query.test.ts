/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildTemplateConversationFilter,
  initialTemplateTableView,
  parseTemplateTableView,
  writeSavedTemplateTableView,
} from './template_table_query';

describe('template table query', () => {
  it('filters to one template and its selected fields', () => {
    expect(
      buildTemplateConversationFilter({
        templateId: 'investigation',
        selectFilters: { status: 'open', severity: '' },
        updatedWithin: 'all',
      })
    ).toBe('template_id: "investigation" and metadata.status: "open"');
  });

  it('quotes values so they stay a single term', () => {
    expect(
      buildTemplateConversationFilter({
        templateId: 'invest"igation',
        selectFilters: { 'not a field': 'open' },
        updatedWithin: 'all',
      })
    ).toBe('template_id: "invest\\"igation"');
  });

  it('adds an updated-at lower bound from a fixed clock', () => {
    expect(
      buildTemplateConversationFilter({
        templateId: 'investigation',
        selectFilters: {},
        updatedWithin: '7d',
        now: Date.parse('2026-12-08T00:00:00.000Z'),
      })
    ).toBe('template_id: "investigation" and updated_at >= "2026-12-01T00:00:00.000Z"');
  });

  it('reads filters from the URL', () => {
    expect(
      parseTemplateTableView('q=host&updated=7d&field.status=open&field.bad%20name=x')
    ).toEqual({
      search: 'host',
      selectFilters: { status: 'open' },
      updatedWithin: '7d',
    });
  });

  it('restores a saved view when the URL has no filters', () => {
    writeSavedTemplateTableView('investigation', {
      search: 'host',
      selectFilters: { severity: 'high' },
      updatedWithin: '30d',
    });

    expect(initialTemplateTableView('investigation', '')).toEqual({
      search: 'host',
      selectFilters: { severity: 'high' },
      updatedWithin: '30d',
    });
    expect(initialTemplateTableView('investigation', '?field.status=closed').selectFilters).toEqual(
      {
        status: 'closed',
      }
    );
  });
});
