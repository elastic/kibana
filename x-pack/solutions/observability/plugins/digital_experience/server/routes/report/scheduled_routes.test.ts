/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { APM_API_PRIVILEGE, DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import {
  REPORT_DELIVERY_CONNECTORS_ENDPOINT,
  SCHEDULED_REPORTS_CREATE_ENDPOINT,
  SCHEDULED_REPORTS_LIST_ENDPOINT,
  SCHEDULED_REPORT_DELETE_ENDPOINT,
  SCHEDULED_REPORT_RUN_ENDPOINT,
  SCHEDULED_REPORT_SET_ENABLED_ENDPOINT,
  SCHEDULED_REPORT_UPDATE_ENDPOINT,
  scheduledReportsRouteRepository,
} from './scheduled_routes';

describe('scheduledReportsRouteRepository', () => {
  const validBody = {
    reportType: 'scorecard' as const,
    name: 'Weekly scorecard: shop',
    lookbackDays: 7,
    schedule: {
      frequency: 'WEEKLY' as const,
      weekday: 'MO' as const,
      hour: 9,
      minute: 0,
      timeZone: 'UTC',
    },
    connectorId: 'email-1',
    recipients: ['team@example.com'],
    enabled: true,
  };

  it('requires read privileges for listing and manage privileges for connectors and mutations', () => {
    expect(scheduledReportsRouteRepository[REPORT_DELIVERY_CONNECTORS_ENDPOINT].security).toEqual({
      authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manage] },
    });
    expect(scheduledReportsRouteRepository[SCHEDULED_REPORTS_LIST_ENDPOINT].security).toEqual({
      authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read, APM_API_PRIVILEGE] },
    });
    for (const endpoint of [
      SCHEDULED_REPORTS_CREATE_ENDPOINT,
      SCHEDULED_REPORT_UPDATE_ENDPOINT,
      SCHEDULED_REPORT_SET_ENABLED_ENDPOINT,
      SCHEDULED_REPORT_RUN_ENDPOINT,
      SCHEDULED_REPORT_DELETE_ENDPOINT,
    ] as const) {
      expect(scheduledReportsRouteRepository[endpoint].security).toEqual({
        authz: {
          requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manage, APM_API_PRIVILEGE],
        },
      });
    }
  });

  it('validates schedule frequency fields, IANA time zones, recipient emails, and Liquid delimiters', () => {
    const schema = scheduledReportsRouteRepository[SCHEDULED_REPORTS_CREATE_ENDPOINT].params;

    expect(schema.safeParse({ path: { serviceName: 'shop' }, body: validBody }).success).toBe(true);
    expect(
      schema.safeParse({
        path: { serviceName: 'shop' },
        body: { ...validBody, schedule: { ...validBody.schedule, timeZone: 'America/New_York' } },
      }).success
    ).toBe(true);

    expect(
      schema.safeParse({
        path: { serviceName: 'shop' },
        body: {
          ...validBody,
          schedule: { frequency: 'WEEKLY', hour: 9, minute: 0, timeZone: 'UTC' },
        },
      }).success
    ).toBe(false);

    expect(
      schema.safeParse({
        path: { serviceName: 'shop' },
        body: {
          ...validBody,
          schedule: { frequency: 'MONTHLY', monthday: 31, hour: 9, minute: 0, timeZone: 'UTC' },
        },
      }).success
    ).toBe(false);

    // Accepts canonical IANA zones supported by Workflows' `ScheduledTriggerSchema` (e.g. `Europe/Kyiv`).
    expect(
      schema.safeParse({
        path: { serviceName: 'shop' },
        body: { ...validBody, schedule: { ...validBody.schedule, timeZone: 'Europe/Kyiv' } },
      }).success
    ).toBe(true);

    // Rejects unknown zones, UTC offsets, mismatched case, and legacy aliases (e.g. `Europe/Kiev`)
    // that Workflows' `ScheduledTriggerSchema` rejects.
    for (const badZone of ['Not/A_Real_Zone', '+02:00', 'utc', 'Europe/Kiev']) {
      expect(
        schema.safeParse({
          path: { serviceName: 'shop' },
          body: {
            ...validBody,
            schedule: { ...validBody.schedule, timeZone: badZone },
          },
        }).success
      ).toBe(false);
    }

    // Rejects blank names, connector IDs, and environment strings.
    for (const blankBody of [
      { ...validBody, name: '   ' },
      { ...validBody, connectorId: '   ' },
      { ...validBody, environment: '   ' },
    ]) {
      expect(
        schema.safeParse({
          path: { serviceName: 'shop' },
          body: blankBody,
        }).success
      ).toBe(false);
    }

    // Rejects Liquid template delimiters that would fail Workflows YAML validation.
    for (const invalid of [
      { path: { serviceName: 'shop {{ env' }, body: validBody },
      { path: { serviceName: 'shop' }, body: { ...validBody, name: 'Weekly {{ team' } },
      { path: { serviceName: 'shop' }, body: { ...validBody, name: 'Weekly {% if x %}' } },
      { path: { serviceName: 'shop' }, body: { ...validBody, environment: 'prod {{ x' } },
      { path: { serviceName: 'shop' }, body: { ...validBody, connectorId: 'conn-{%' } },
      { path: { serviceName: 'shop' }, body: { ...validBody, kuery: 'url.path : "{{ x"' } },
      { path: { serviceName: 'shop' }, body: { ...validBody, filters: 'not-valid-rison' } },
      { path: { serviceName: 'shop' }, body: { ...validBody, kuery: 'browser.* : "Chrome"' } },
    ]) {
      expect(schema.safeParse(invalid).success).toBe(false);
    }

    // Accepts valid Overview filters and KQL queries.
    expect(
      schema.safeParse({
        path: { serviceName: 'shop' },
        body: {
          ...validBody,
          filters:
            '!((meta:(alias:!n,disabled:!f,key:device,negate:!f,params:(query:Mobile),type:phrase)))',
          kuery: 'user_agent.name : "Chrome"',
        },
      }).success
    ).toBe(true);

    // Listing still allows arbitrary service names.
    expect(
      scheduledReportsRouteRepository[SCHEDULED_REPORTS_LIST_ENDPOINT].params.safeParse({
        path: { serviceName: 'shop {{ legacy' },
      }).success
    ).toBe(true);

    expect(
      schema.safeParse({
        path: { serviceName: 'shop' },
        body: { ...validBody, recipients: ['not-an-email'] },
      }).success
    ).toBe(false);

    expect(
      schema.safeParse({
        path: { serviceName: 'shop' },
        body: { ...validBody, reportType: 'unknown' },
      }).success
    ).toBe(false);
  });

  it('accepts Slack and Teams delivery, alone or with email, and bounds what they take', () => {
    const schema = scheduledReportsRouteRepository[SCHEDULED_REPORTS_CREATE_ENDPOINT].params;
    const { connectorId, recipients, ...withoutEmail } = validBody;
    const parse = (body: object) => schema.safeParse({ path: { serviceName: 'shop' }, body });

    expect(connectorId).toBe('email-1');
    expect(recipients).toHaveLength(1);
    expect(
      parse({
        ...withoutEmail,
        recipients: [],
        slack: { connectorId: 'slack2-1', channel: 'C0123456789' },
      }).success
    ).toBe(true);
    expect(
      parse({ ...withoutEmail, recipients: [], slack: { connectorId: 'slack-1' } }).success
    ).toBe(true);
    // A report that is not emailed needs no recipients list at all.
    expect(parse({ ...withoutEmail, teams: { connectorId: 'teams-1' } }).success).toBe(true);
    expect(
      parse({ ...withoutEmail, recipients: [], teams: { connectorId: 'teams-1' } }).success
    ).toBe(true);
    expect(
      parse({
        ...validBody,
        slack: { connectorId: 'slack2-1', channel: 'C0123456789' },
        teams: { connectorId: 'teams-1' },
      }).success
    ).toBe(true);

    for (const invalid of [
      { ...validBody, slack: { connectorId: '  ' } },
      { ...validBody, slack: { connectorId: 'slack2-1', channel: '   ' } },
      { ...validBody, slack: { connectorId: 'slack2-1', channel: 'C{{ x' } },
      { ...validBody, slack: { connectorId: 'slack2-1', channel: 'C'.repeat(201) } },
      { ...validBody, slack: { connectorId: 'slack-{%' } },
      { ...validBody, teams: { connectorId: '  ' } },
      { ...validBody, teams: { connectorId: 'teams-{{' } },
    ]) {
      expect(parse(invalid).success).toBe(false);
    }
  });

  it('accepts the choice to send only on a regression as a boolean', () => {
    const schema = scheduledReportsRouteRepository[SCHEDULED_REPORTS_CREATE_ENDPOINT].params;
    const parse = (onlyOnRegression: unknown) =>
      schema.safeParse({ path: { serviceName: 'shop' }, body: { ...validBody, onlyOnRegression } });

    expect(parse(true).success).toBe(true);
    expect(parse(false).success).toBe(true);
    expect(parse('yes').success).toBe(false);
    expect(schema.safeParse({ path: { serviceName: 'shop' }, body: validBody }).success).toBe(true);
  });

  it('returns 404 when the Digital Experience feature flag is off', async () => {
    const handler = scheduledReportsRouteRepository[SCHEDULED_REPORTS_LIST_ENDPOINT]
      .handler as unknown as (resources: unknown) => Promise<unknown>;

    await expect(
      handler({
        params: { path: { serviceName: 'shop' } },
        context: {
          core: Promise.resolve({
            featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(false) },
          }),
        },
        request: { spaceId: 'default' },
        logger: loggingSystemMock.create().get(),
        getScheduledReportsServices: jest.fn(),
      })
    ).rejects.toMatchObject({ output: { statusCode: 404 } });
  });
});
