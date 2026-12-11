/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { errorsEnvironmentsSearch } from './environments_search';

const PARAMS = { indices: LOCAL_INDICES, serviceName: 'shop', start: 1000, end: 2000 };

describe('errorsEnvironmentsSearch', () => {
  it('searches the browser documents of the application in the local OTel logs', () => {
    const request = errorsEnvironmentsSearch(PARAMS);
    const { filter } = request.query.bool;

    expect(request).toMatchObject({ index: 'logs-*.otel-*', size: 0, ignore_unavailable: true });
    expect(filter).toContainEqual({ term: { 'telemetry.sdk.language': 'webjs' } });
    expect(filter).toContainEqual({ term: { 'service.name': 'shop' } });
  });

  it('lists every environment of the application, whatever the groups are filtered to', () => {
    const { aggs } = errorsEnvironmentsSearch(PARAMS);

    expect(aggs.environments).toBeDefined();
    expect(aggs.environmentNames).toBeDefined();
    expect(aggs.environmentNotDefined).toBeDefined();
    expect(Object.keys(aggs)).toHaveLength(3);
  });

  it('keeps the documents the KQL query matches', () => {
    const kuery = { match: { 'browser.name': 'Chrome' } };

    expect(errorsEnvironmentsSearch({ ...PARAMS, kuery }).query.bool.filter).toContainEqual(kuery);
    expect(errorsEnvironmentsSearch(PARAMS).query.bool.filter).not.toContainEqual(kuery);
  });
});
