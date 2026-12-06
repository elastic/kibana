/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import {
  DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW,
  type DigitalExperienceScorecardReportTemplateValues,
} from '.';

const baseValues: DigitalExperienceScorecardReportTemplateValues = {
  name: 'Weekly scorecard: checkout-web',
  serviceName: 'checkout-web',
  lookbackDays: 7,
  frequency: 'WEEKLY',
  weekday: 'MO',
  hour: 9,
  minute: 0,
  timeZone: 'UTC',
  connectorId: 'email-connector-1',
  recipients: ['team@example.com'],
};

describe('DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW', () => {
  it('renders a weekly schedule with scorecard and email steps', () => {
    const parsed = parse(DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate(baseValues));

    expect(parsed).toMatchObject({
      version: '1',
      name: 'Weekly scorecard: checkout-web',
      description: 'Emails the Digital Experience scorecard of checkout-web',
      enabled: false,
      consts: {
        service_name: 'checkout-web',
        environment: 'ENVIRONMENT_ALL',
        filters: '',
        kuery: '',
        email_subject: 'Weekly scorecard: checkout-web',
      },
      triggers: [
        {
          type: 'scheduled',
          with: {
            rrule: {
              freq: 'WEEKLY',
              interval: 1,
              tzid: 'UTC',
              byweekday: ['MO'],
              byhour: [9],
              byminute: [0],
            },
          },
        },
        { type: 'manual' },
      ],
      steps: [
        {
          name: 'scorecard',
          type: 'digital-experience.getScorecardReport',
          with: {
            service_name: '{{ consts.service_name }}',
            environment: '{{ consts.environment }}',
            filters: '{{ consts.filters }}',
            kuery: '{{ consts.kuery }}',
            lookback_days: 7,
            time_zone: 'UTC',
          },
        },
        {
          name: 'scorecard_pdf',
          type: 'digital-experience.renderScorecardPdf',
          with: { report: '${{ steps.scorecard.output.report }}', time_zone: 'UTC' },
        },
        {
          name: 'send_email',
          type: 'email',
          'connector-id': 'email-connector-1',
          with: {
            to: ['team@example.com'],
            subject: '{{ consts.email_subject }}',
            message: '{{ steps.scorecard.output.summary }}',
            attachments: ['${{ steps.scorecard_pdf.output }}'],
          },
        },
      ],
    });
  });

  it('includes environment in consts and description when specified', () => {
    const parsed = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        environment: 'production',
      })
    );

    expect(parsed.consts.environment).toBe('production');
    expect(parsed.description).toBe(
      'Emails the Digital Experience scorecard of checkout-web (production)'
    );
  });

  it('formats ENVIRONMENT_NOT_DEFINED in description and omits ENVIRONMENT_ALL', () => {
    const notDefined = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        environment: 'ENVIRONMENT_NOT_DEFINED',
      })
    );
    expect(notDefined.description).toBe(
      'Emails the Digital Experience scorecard of checkout-web (Not defined)'
    );
    expect(notDefined.consts.environment).toBe('ENVIRONMENT_NOT_DEFINED');

    const all = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        environment: 'ENVIRONMENT_ALL',
      })
    );
    expect(all.description).toBe('Emails the Digital Experience scorecard of checkout-web');
  });

  it('renders daily and monthly schedules with matching rrule fields', () => {
    const daily = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        frequency: 'DAILY',
        hour: 8,
        minute: 30,
        timeZone: 'America/New_York',
      })
    );
    expect(daily.triggers[0].with.rrule).toEqual({
      freq: 'DAILY',
      interval: 1,
      tzid: 'America/New_York',
      byhour: [8],
      byminute: [30],
    });
    expect(daily.steps[0].with.time_zone).toBe('America/New_York');

    const monthly = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        frequency: 'MONTHLY',
        monthday: 15,
        hour: 14,
        minute: 15,
      })
    );
    expect(monthly.triggers[0].with.rrule).toEqual({
      freq: 'MONTHLY',
      interval: 1,
      tzid: 'UTC',
      bymonthday: [15],
      byhour: [14],
      byminute: [15],
    });
  });

  it('keeps YAML special characters and balanced Liquid syntax literal via JSON tokens and consts', () => {
    const parsed = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        name: 'Report: {{ env }} "prod"',
        serviceName: 'app: "{{ evil }}"',
        environment: 'env: {% if true %}x{% endif %}',
        frequency:
          'WEEKLY\nsteps: []' as DigitalExperienceScorecardReportTemplateValues['frequency'],
      })
    );

    expect(parsed.name).toBe('Report: {{ env }} "prod"');
    expect(parsed.consts).toEqual({
      service_name: 'app: "{{ evil }}"',
      environment: 'env: {% if true %}x{% endif %}',
      filters: '',
      kuery: '',
      email_subject: 'Report: {{ env }} "prod"',
    });
    expect(parsed.triggers[0].with.rrule.freq).toBe('WEEKLY\nsteps: []');
    expect(parsed.steps).toHaveLength(3);
  });

  it('passes filters and kuery via consts when provided', () => {
    const parsed = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        filters:
          '!((meta:(alias:!n,disabled:!f,key:device,negate:!f,params:(query:Mobile),type:phrase)))',
        kuery: 'user_agent.name : "Chrome"',
      })
    );

    expect(parsed.consts.filters).toBe(
      '!((meta:(alias:!n,disabled:!f,key:device,negate:!f,params:(query:Mobile),type:phrase)))'
    );
    expect(parsed.consts.kuery).toBe('user_agent.name : "Chrome"');
  });
});
