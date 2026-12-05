/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import catalogV1 from './catalog_v1.json';
import { findCatalogProblems, loadCatalog, parseCatalog } from './load_catalog';
import { SIGNAL_TEMPLATES } from '../signals/signal_templates';

describe('signal catalog', () => {
  it('parses the built-in catalog with no cross-entry problems', () => {
    const catalog = loadCatalog();
    expect(findCatalogProblems(catalog)).toEqual([]);
    expect(catalog.entries.length).toBeGreaterThan(SIGNAL_TEMPLATES.length);
  });

  it('cites a source on every entry', () => {
    for (const entry of loadCatalog().entries) {
      expect(entry.sources.length).toBeGreaterThan(0);
    }
  });

  it('keeps every SIGNAL_TEMPLATES field as a known field', () => {
    const known = new Set(
      loadCatalog().entries.flatMap((entry) => entry.known_fields.map(({ name }) => name))
    );
    const templateFields = SIGNAL_TEMPLATES.flatMap((template) =>
      template.variants.map(({ field }) => field.replace(/^metrics\./, ''))
    );
    expect(templateFields.filter((field) => !known.has(field))).toEqual([]);
  });

  it('rejects an unresolved ratio_pair', () => {
    const broken = structuredClone(catalogV1);
    const errorEntry = broken.entries.find(({ ratio_pair: pair }) => pair !== null);
    if (!errorEntry) throw new Error('catalog has no ratio pair');
    errorEntry.ratio_pair = 'no.such.signal';
    expect(() => parseCatalog(broken)).toThrow(/does not resolve/);
  });

  it('rejects an entry citing an unknown source', () => {
    const broken = structuredClone(catalogV1);
    broken.entries[0].sources = ['nowhere'];
    expect(() => parseCatalog(broken)).toThrow(/unknown source nowhere/);
  });

  it('rejects an unknown unit', () => {
    const broken = structuredClone(catalogV1);
    (broken.entries[0] as { unit: string }).unit = 'furlongs';
    expect(() => parseCatalog(broken)).toThrow();
  });
});
