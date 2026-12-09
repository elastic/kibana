/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SCAN_SOURCE_BY_CONNECTOR_TYPE } from '@kbn/nightshift-investigations-plugin/common';
import { scanSourceIcon } from './connector_type_icon';

describe('scanSourceIcon', () => {
  it('shows the Elasticsearch logo for the data scan, which has no connector type', () => {
    expect(scanSourceIcon('elasticsearch')).toBe('logoElasticsearch');
  });

  it('keeps the Elasticsearch logo now that the connector type is a scan source too', () => {
    expect(SCAN_SOURCE_BY_CONNECTOR_TYPE['.elasticsearch']).toBe('elasticsearch');
    expect(scanSourceIcon('elasticsearch')).toBe('logoElasticsearch');
  });

  it.each(['github', 'rootly', 'pagerduty'])('shows a logo of its own for %s', (source) => {
    expect(scanSourceIcon(source)).not.toBe('plugs');
  });
});
