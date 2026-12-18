/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode } from '@kbn/rison';
import { FILTERS_PARAM_MAX_LENGTH } from '../../common/filters_param';
import { mobileFiltersParam } from '../../common/mobile/mobile_filters';
import { SAVED_VIEW_TYPE } from '../../common/saved_views';
import { savedViewSavedObjectType } from './saved_view';

interface Schema {
  validate: (value: unknown) => unknown;
}

interface ModelVersion {
  changes: unknown[];
  schemas: { create: Schema; forwardCompatibility: Schema };
}

// The type gives its model versions as a map, never as a provider function.
const modelVersions = savedViewSavedObjectType.modelVersions as unknown as Record<
  number,
  ModelVersion
>;

const createSchema = (): Schema => modelVersions[3].schemas.create;

const forwardSchema = (): Schema => modelVersions[3].schemas.forwardCompatibility;

describe('the saved view saved object type', () => {
  it('is registered under its name, in the space it is saved in, and able to be shared later', () => {
    // A shipped single-space type can never become shareable, a multiple-isolated one can.
    expect(savedViewSavedObjectType).toMatchObject({
      name: SAVED_VIEW_TYPE,
      namespaceType: 'multiple-isolated',
      hidden: false,
    });
  });

  it('maps nothing: a space’s views are read whole, not searched', () => {
    expect(savedViewSavedObjectType.mappings).toEqual({ dynamic: false, properties: {} });
  });

  it('is titled by its name, and can be exported and imported', () => {
    const { management } = savedViewSavedObjectType;

    expect(management?.importableAndExportable).toBe(true);
    expect(
      management?.getTitle?.({
        attributes: { name: 'Safari on iOS' },
        id: 'a',
        type: SAVED_VIEW_TYPE,
        references: [],
      })
    ).toBe('Safari on iOS');
  });

  it('adds optional Sessions filters without migrating Overview views', () => {
    expect(Object.keys(modelVersions)).toEqual(['1', '2', '3']);
    expect(modelVersions[1].changes).toEqual([]);
    expect(modelVersions[2].changes).toEqual([]);
    expect(modelVersions[3].changes).toEqual([]);
    const view = { name: 'a', sessions: encode({ version: 1, country: 'DE' }) };
    expect(modelVersions[1].schemas.forwardCompatibility.validate(view)).toEqual({ name: 'a' });
    for (const schema of [createSchema(), forwardSchema()]) {
      expect(schema.validate(view)).toEqual(view);
      expect(() => schema.validate({ ...view, sessions: 'broken' })).toThrow();
      expect(() => schema.validate({ ...view, percentile: '95' })).toThrow();
    }
  });

  it('adds the Sessions experience filter in v3, which v2 never wrote', () => {
    const view = { name: 'a', sessions: encode({ version: 1, experience: 'frustrated' }) };
    for (const schema of [createSchema(), forwardSchema()]) {
      expect(schema.validate(view)).toEqual(view);
      expect(() =>
        schema.validate({ ...view, sessions: encode({ version: 1, experience: 'bad' }) })
      ).toThrow();
    }
    expect(() => modelVersions[2].schemas.create.validate(view)).toThrow();
    expect(() => modelVersions[2].schemas.forwardCompatibility.validate(view)).toThrow();
    const withoutExperience = { name: 'a', sessions: encode({ version: 1, country: 'DE' }) };
    expect(modelVersions[2].schemas.create.validate(withoutExperience)).toEqual(withoutExperience);
  });

  it('validates Errors and Network fields on both writes and reads in v2', () => {
    const errorFacets = encode({ errorType: [{ value: 'TypeError', exclude: true }] });
    const networkFacets = encode({ method: [{ value: 'POST', exclude: false }] });
    const errors = { name: 'a', tab: 'errors', errorFacets, kuery: 'a: b' };
    const network = { name: 'b', tab: 'network', networkFacets };
    for (const schema of [createSchema(), forwardSchema()]) {
      expect(schema.validate(errors)).toEqual(errors);
      expect(schema.validate(network)).toEqual(network);
      expect(() => schema.validate({ ...errors, errorFacets: networkFacets })).toThrow();
      expect(() => schema.validate({ ...network, networkFacets: 'invalid' })).toThrow();
      expect(() => schema.validate({ ...errors, filters: 'broken' })).toThrow();
      expect(() => schema.validate({ ...network, kuery: 'a: b' })).toThrow();
      expect(() => schema.validate({ ...network, errorFacets })).toThrow();
      expect(() => schema.validate({ ...network, tab: 'other' })).toThrow();
    }
  });

  it('keeps mobile scope and filters in v2 only, ignoring future fields on read', () => {
    const freezes = { name: 'Freezes', tab: 'mobileCrashes', crashKind: 'freezes' };
    const overview = {
      name: 'Android',
      tab: 'mobileOverview',
      mobileFilters: mobileFiltersParam.encode({ os: [{ value: 'Android', exclude: false }] }),
      kuery: 'a: b',
      rangeFrom: 'now-1h',
      rangeTo: 'now',
    };
    expect(modelVersions[1].schemas.forwardCompatibility.validate(freezes)).toEqual({
      name: 'Freezes',
    });
    for (const view of [freezes, overview]) {
      expect(createSchema().validate(view)).toEqual(view);
      expect(forwardSchema().validate({ ...view, future: true })).toEqual(view);
    }
  });

  it.each([
    { tab: 'mobileOverview', crashKind: 'freezes' },
    { tab: 'mobileOverview', filters: encode([]) },
    { tab: 'mobileCrashes', crashKind: 'crashes' },
    { tab: 'mobileCrashes', mobileFilters: 'broken' },
    { tab: 'mobileOverview', mobileFilters: 'x'.repeat(FILTERS_PARAM_MAX_LENGTH + 1) },
    { tab: 'mobileOverview', rangeTo: 'now' },
    { tab: 'mobileCrashes', kuery: 'a: (' },
    { tab: 'network', mobileFilters: encode([]) },
    { crashKind: 'freezes' },
  ])('rejects invalid mobile fields on v2 writes and reads #%#', (state) => {
    for (const schema of [createSchema(), forwardSchema()]) {
      expect(() => schema.validate({ name: 'a', ...state })).toThrow();
    }
  });

  it('accepts what a view keeps, up to what the routes take', () => {
    expect(() =>
      createSchema().validate({
        name: 'checkout in Germany',
        description: 'The page loads of /checkout from Germany',
        filters: '!((meta:(key:country,params:(query:DE),type:phrase)))',
        kuery: 'user_agent.name : "Chrome"',
        percentile: '95',
        rangeFrom: 'now-7d',
        rangeTo: 'now',
      })
    ).not.toThrow();
    expect(() => createSchema().validate({ name: 'a' })).not.toThrow();
  });

  it.each([
    ['no name', {}],
    ['an empty name', { name: '' }],
    ['a name too long', { name: 'x'.repeat(257) }],
    ['a description too long', { name: 'a', description: 'x'.repeat(1025) }],
    ['filters too long', { name: 'a', filters: 'x'.repeat(8193) }],
    ['a query too long', { name: 'a', kuery: 'x'.repeat(2049) }],
    ['a percentile that is not offered', { name: 'a', percentile: '42' }],
    ['a time range too long', { name: 'a', rangeFrom: 'x'.repeat(129) }],
  ])('rejects %s', (_, attributes) => {
    expect(() => createSchema().validate(attributes)).toThrow();
  });

  it('ignores what a newer version added, rather than failing on it', () => {
    expect(() => forwardSchema().validate({ name: 'a', somethingNew: 1 })).not.toThrow();
  });
});
