/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { CentreonInfraMonitoring } from './centreon_infra_monitoring';
import { API_URL, makeCtx, NOT_CENTREON, PORTAL_PAGE, responding } from './test_helpers';

describe('Centreon Infra Monitoring connector spec', () => {
  it('keeps the forced status for workflows, and marks what each action changes', () => {
    expect(
      Object.entries(CentreonInfraMonitoring.actions).map(([name, { scope, isTool }]) => [
        name,
        scope,
        isTool,
      ])
    ).toEqual([
      ['listResources', 'read', true],
      ['getResource', 'read', true],
      ['getTimeline', 'read', true],
      ['listDowntimes', 'read', true],
      ['listHostGroups', 'read', true],
      ['listMonitoringServers', 'read', true],
      ['acknowledge', 'destroy', true],
      ['removeAcknowledgement', 'destroy', true],
      ['scheduleDowntime', 'write', true],
      ['cancelDowntime', 'destroy', true],
      ['runCheck', 'write', true],
      ['addComment', 'write', true],
      ['submitResult', 'destroy', false],
    ]);
  });

  it('tells an agent to wait for a request before it changes what exists', () => {
    const changing = Object.values(CentreonInfraMonitoring.actions).filter(
      ({ scope, isTool }) => scope === 'destroy' && isTool
    );
    expect(changing).toHaveLength(3);
    for (const { description } of changing) {
      expect(description).toContain('Call it only when the user or your instructions ask for it');
    }
  });

  it.each(['scheduleDowntime', 'addComment'])(
    'tells an agent to look for the result of %s before another try',
    (name) => {
      expect(CentreonInfraMonitoring.actions[name].description).toContain('before you try again');
    }
  );

  it('checks the URL against the allowed hosts', () => {
    expect(CentreonInfraMonitoring.validateUrls).toEqual({ fields: ['url'] });
  });

  it('sends the token in the header of Centreon', () => {
    const schema = generateSecretsSchemaFromSpec(CentreonInfraMonitoring.auth);
    const secrets = { authType: 'api_key_header_with_tls', apiKey: 'token' };
    expect(schema.parse(secrets)).toEqual({ ...secrets, headerField: 'X-AUTH-TOKEN' });
    expect(schema.safeParse({ ...secrets, apiKey: '' }).success).toBe(false);
  });

  describe('connection test', () => {
    it('reads one resource', async () => {
      const request = responding(200, { result: [], meta: { page: 1, limit: 1, total: 0 } });
      await expect(CentreonInfraMonitoring.test.handler(makeCtx(request))).resolves.toEqual({});
      expect(request.mock.calls).toEqual([
        [{ method: 'GET', url: `${API_URL}/monitoring/resources`, params: { limit: 1 } }],
      ]);
    });

    it('fails when a page responds in place of the API', async () => {
      const request = responding(200, PORTAL_PAGE);
      await expect(CentreonInfraMonitoring.test.handler(makeCtx(request))).rejects.toThrow(
        NOT_CENTREON
      );
    });
  });
});
