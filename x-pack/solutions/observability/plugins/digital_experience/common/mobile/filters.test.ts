/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_FIELDS } from '../otel_data';
import { mobileDocuments } from './documents';
import { MOBILE_FIELDS } from './fields';
import { mobilePanelQuery, withEnvironment, withoutMobileFilters } from './filters';

const include = (...values: string[]) => values.map((value) => ({ value, exclude: false }));
const exclude = (...values: string[]) => values.map((value) => ({ value, exclude: true }));

describe('mobilePanelQuery', () => {
  it('sends the application as a param', () => {
    const { query, params } = mobilePanelQuery({ serviceName: 'shop-mobile' }).toRequest();

    expect(query).toContain('`service.name` == ?service_name');
    expect(params).toEqual([{ service_name: 'shop-mobile' }]);
  });

  it('covers every platform, release and connection without filters', () => {
    const { query } = mobilePanelQuery({ serviceName: 'shop-mobile', filters: {} }).toRequest();

    expect(query).toBe(
      `${mobileDocuments().toRequest().query} | WHERE \`service.name\` == ?service_name`
    );
  });

  it('reads the device by its identifier and the country from the event or its resource, by ECS or OTel names', () => {
    const { query } = mobilePanelQuery({
      serviceName: 'shop-mobile',
      filters: { device: include('iPhone15,2'), country: exclude('US') },
    }).toRequest();

    expect(query).toContain(
      '| WHERE CASE(TRIM(TO_STRING(`resource.attributes.device.model.identifier`)) IN ("", "null"), NULL, TRIM(TO_STRING(`resource.attributes.device.model.identifier`))) IN ("iPhone15,2")'
    );
    expect(query).toContain(
      'COALESCE(CASE(`attributes.client.geo.country_iso_code` != "", `attributes.client.geo.country_iso_code`, NULL), CASE(`resource.attributes.client.geo.country_iso_code` != "", `resource.attributes.client.geo.country_iso_code`, NULL), CASE(`attributes.geo.country.iso_code` != "", `attributes.geo.country.iso_code`, NULL), CASE(`resource.attributes.geo.country.iso_code` != "", `resource.attributes.geo.country.iso_code`, NULL)) IS NULL OR NOT ('
    );
  });

  it('keeps the documents with any included value of each filter, as escaped literals', () => {
    const { query } = mobilePanelQuery({
      serviceName: 'shop-mobile',
      filters: {
        os: include('iPadOS'),
        release: include('1.2.3', '2.0.0 "beta"'),
        network: include('cell'),
      },
    }).toRequest();

    expect(query).toContain('| WHERE `resource.attributes.os.name` IN ("iPadOS")');
    expect(query).toContain('| WHERE `service.version` IN ("1.2.3", "2.0.0 \\"beta\\"")');
    expect(query).toContain('| WHERE `attributes.network.connection.type` IN ("cell")');
  });

  it('leaves out the documents with an excluded value, but keeps those without the field', () => {
    const { query } = mobilePanelQuery({
      serviceName: 'shop-mobile',
      filters: { release: [...include('2.0.0'), ...exclude('1.0.0')] },
    }).toRequest();

    expect(query).toContain('| WHERE `service.version` IN ("2.0.0")');
    expect(query).toContain(
      '| WHERE `service.version` IS NULL OR NOT (`service.version` IN ("1.0.0"))'
    );
  });

  it('matches an OS version by the OS name and major, so Android and iOS majors stay apart', () => {
    const { query } = mobilePanelQuery({
      serviceName: 'shop-mobile',
      filters: { osVersion: include('iOS 18') },
    }).toRequest();

    expect(query).toMatch(
      /CONCAT\(`resource\.attributes\.os\.name`, " ", MV_FIRST\(SPLIT\(`resource\.attributes\.os\.version`, "\."\)\)\)\) IN \("iOS 18"\)/
    );
  });
});

describe('withoutMobileFilters', () => {
  it('drops the named filters and keeps the others', () => {
    expect(
      withoutMobileFilters(
        { serviceName: 'shop-mobile', filters: { os: include('iOS'), release: include('1.0.0') } },
        ['release']
      )
    ).toEqual({ serviceName: 'shop-mobile', filters: { os: include('iOS') } });
  });
});

describe('withEnvironment', () => {
  const print = (environment?: string) =>
    withEnvironment(mobileDocuments(), environment).print('basic');

  it("reads the environment fields the routes' environmentFilter reads", () => {
    expect([MOBILE_FIELDS.environment, MOBILE_FIELDS.environmentName]).toEqual(ENVIRONMENT_FIELDS);
  });

  it('filters nothing for all environments', () => {
    expect(print(undefined)).toBe(mobileDocuments().print('basic'));
    expect(print('ENVIRONMENT_ALL')).toBe(mobileDocuments().print('basic'));
  });

  it('matches either environment field', () => {
    expect(print('production')).toContain(
      '| WHERE `service.environment` == "production" OR `resource.attributes.deployment.environment.name` == "production"'
    );
  });

  it(`matches APM's sentinel or no environment for "Not defined"`, () => {
    expect(print('ENVIRONMENT_NOT_DEFINED')).toContain(
      // AND binds tighter than OR, so the composer needs no parentheses.
      '| WHERE `service.environment` == "ENVIRONMENT_NOT_DEFINED" OR `service.environment` IS NULL AND `resource.attributes.deployment.environment.name` IS NULL'
    );
  });
});
