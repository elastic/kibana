/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { actionType, sandboxConnector } from '../../../data/sandbox_connectors/test_utils';
import { buildHttpPresetConnector, getHttpPreset, withHttpPresets } from './http_presets';

const pagerDuty = getHttpPreset('nightshift-http-pagerduty')!;
const rootly = getHttpPreset('nightshift-http-rootly')!;

describe('buildHttpPresetConnector', () => {
  it('fixes the PagerDuty URL and headers and puts the key only in a secret header', () => {
    const body = buildHttpPresetConnector(pagerDuty, { name: ' PagerDuty ', apiKey: ' abc123 ' });

    expect(body).toEqual({
      name: 'PagerDuty',
      connector_type_id: '.http',
      config: {
        url: 'https://api.pagerduty.com',
        headers: {
          Accept: 'application/vnd.pagerduty+json;version=2',
          'Content-Type': 'application/json',
        },
        hasAuth: false,
        authType: null,
      },
      secrets: { secretHeaders: { Authorization: 'Token token=abc123' } },
    });
    expect(JSON.stringify(body.config)).not.toContain('abc123');
  });

  it('uses a bearer token, the JSON:API headers and the /v1 base URL for Rootly', () => {
    const body = buildHttpPresetConnector(rootly, { name: 'Rootly', apiKey: 'xyz' });

    expect(body.config).toEqual({
      url: 'https://api.rootly.com/v1',
      headers: {
        Accept: 'application/vnd.api+json',
        'Content-Type': 'application/vnd.api+json',
      },
      hasAuth: false,
      authType: null,
    });
    expect(body.secrets).toEqual({ secretHeaders: { Authorization: 'Bearer xyz' } });
    expect(JSON.stringify(body.config)).not.toContain('xyz');
  });
});

describe('withHttpPresets', () => {
  const http = {
    actionType: actionType('.http'),
    connectors: [
      sandboxConnector('pd', { name: 'PagerDuty prod' }),
      sandboxConnector('r', { name: 'rootly' }),
      sandboxConnector('h', { name: 'acme-sre' }),
    ],
    assignedCount: 2,
  };

  it('moves the HTTP connectors named after a preset to its group and counts them', () => {
    const groups = withHttpPresets([http], ['pd', 'h']);

    expect(groups.map(({ actionType: { id } }) => id)).toEqual([
      '.http',
      'nightshift-http-pagerduty',
      'nightshift-http-rootly',
    ]);
    expect(groups[0]).toEqual(
      expect.objectContaining({ connectors: [http.connectors[2]], assignedCount: 1 })
    );
    expect(groups[1]).toEqual(
      expect.objectContaining({ connectors: [http.connectors[0]], assignedCount: 1 })
    );
    expect(groups[2]).toEqual(
      expect.objectContaining({ connectors: [http.connectors[1]], assignedCount: 0 })
    );
    expect(groups[1].actionType.name).toBe('PagerDuty');
    expect(groups[1].preset).toBe(pagerDuty);
  });

  it('leaves out a preset whose service has its own connector type offered', () => {
    const rootlyType = {
      actionType: actionType('.rootly', { source: 'spec' }),
      connectors: [],
      assignedCount: 0,
    };

    const groups = withHttpPresets([http, rootlyType], ['r']);

    expect(groups.map(({ actionType: { id } }) => id)).toEqual([
      '.http',
      '.rootly',
      'nightshift-http-pagerduty',
    ]);
    // An HTTP connector named Rootly stays an HTTP connector then.
    expect(groups[0].connectors.map(({ id }) => id)).toEqual(['r', 'h']);
    expect(groups[0].assignedCount).toBe(1);
  });

  it('adds no presets without the HTTP type', () => {
    const github = { actionType: actionType('.github'), connectors: [], assignedCount: 0 };

    expect(withHttpPresets([github], [])).toEqual([github]);
  });
});
