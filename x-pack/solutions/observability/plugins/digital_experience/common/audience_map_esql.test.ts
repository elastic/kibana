/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { audienceMapQuery, audienceMapSummariesQuery } from './audience_map_esql';
import { LOCAL_INDICES, resolveIndices } from './indices';

describe('audienceMapQuery', () => {
  it('takes the p75 of one vital of the application per country', () => {
    const query = audienceMapQuery('lcp', { serviceName: 'shop', indices: LOCAL_INDICES });

    expect(query).toContain('FROM logs-*.otel-*');
    expect(query).toContain('resource.attributes.service.name == "shop"');
    expect(query).toContain('TO_LOWER(TO_STRING(attributes.browser.web_vital.name)) == "lcp"');
    expect(query).toContain('TO_DOUBLE(attributes.browser.web_vital.value) IS NOT NULL');
    expect(query).toContain(
      'STATS p75 = PERCENTILE(TO_DOUBLE(attributes.browser.web_vital.value), 75) BY country'
    );
  });

  it('reads the country where the Country filter does, and leaves out vitals without one', () => {
    const query = audienceMapQuery('lcp', { serviceName: 'shop', indices: LOCAL_INDICES });

    expect(query).toContain('attributes.client.geo.country_iso_code');
    expect(query).toContain('resource.attributes.client.geo.country_iso_code');
    expect(query).toContain('attributes.geo.country.iso_code');
    expect(query).toContain('resource.attributes.geo.country.iso_code');
    expect(query).toContain('| WHERE country IS NOT NULL');
  });

  it('reads unmapped attributes as null, so a country no index maps does not fail the query', () => {
    expect(audienceMapQuery('inp', { serviceName: 'shop', indices: LOCAL_INDICES })).toMatch(
      /^SET unmapped_fields = "NULLIFY";\nFROM /
    );
  });

  it('narrows the vitals with the filters, a country filter included', () => {
    const query = audienceMapQuery('lcp', {
      serviceName: 'shop',
      indices: LOCAL_INDICES,
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        country: [{ value: 'DE', exclude: true }],
      },
    });

    expect(query).toContain('| EVAL filter_browser = COALESCE(');
    expect(query).toContain('filter_browser IN ("Chrome")');
    expect(query).toContain('(filter_country IS NULL OR NOT filter_country IN ("DE"))');
  });

  it.each(['lcp', 'inp', 'cls'] as const)('is valid ES|QL for %s', (vital) => {
    const { errors } = Parser.parse(
      audienceMapQuery(vital, {
        serviceName: 'shop',
        indices: LOCAL_INDICES,
        environment: 'production',
        filters: {
          country: [{ value: 'NL', exclude: false }],
          appVersion: [{ value: '2.0.0', exclude: true }],
        },
      })
    );
    expect(errors).toEqual([]);
  });

  it('reads the logs and the session summaries of the remote clusters too', () => {
    const indices = resolveIndices(['eu-west']);

    expect(audienceMapQuery('lcp', { serviceName: 'shop', indices })).toContain(
      'FROM logs-*.otel-*,eu-west:logs-*.otel-*'
    );
    expect(audienceMapSummariesQuery('lcp', indices)).toContain(
      'FROM digital-experience-sessions-browser-*,eu-west:digital-experience-sessions-browser-*'
    );
  });
});
