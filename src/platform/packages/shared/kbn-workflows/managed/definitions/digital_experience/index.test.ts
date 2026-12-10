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

const render = (values: Partial<DigitalExperienceScorecardReportTemplateValues> = {}) =>
  parse(DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({ ...baseValues, ...values }));

const stepNames = (parsed: { steps: Array<{ name: string }> }): string[] =>
  parsed.steps.map(({ name }) => name);

describe('DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW', () => {
  it('renders a weekly schedule with scorecard and email steps', () => {
    const parsed = parse(DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate(baseValues));

    expect(parsed).toMatchObject({
      version: '1',
      name: 'Weekly scorecard: checkout-web',
      description: 'Sends the Digital Experience scorecard of checkout-web by email',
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
            only_on_regression: false,
            time_zone: 'UTC',
          },
        },
        {
          name: 'scorecard_pdf',
          type: 'digital-experience.renderScorecardPdf',
          if: '${{ steps.scorecard.output.should_send == true }}',
          with: {
            report: '${{ steps.scorecard.output.report }}',
            links: '${{ steps.scorecard.output.links }}',
            time_zone: 'UTC',
          },
        },
        {
          name: 'send_email',
          type: 'email',
          if: '${{ steps.scorecard.output.should_send == true }}',
          'connector-id': 'email-connector-1',
          with: {
            to: ['team@example.com'],
            subject: '{{ consts.email_subject }}',
            message: '{{ steps.scorecard.output.summary }}',
            attachments: '${{ steps.scorecard_pdf.output.attachments }}',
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
      'Sends the Digital Experience scorecard of checkout-web (production) by email'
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
      'Sends the Digital Experience scorecard of checkout-web (Not defined) by email'
    );
    expect(notDefined.consts.environment).toBe('ENVIRONMENT_NOT_DEFINED');

    const all = parse(
      DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW.yamlTemplate({
        ...baseValues,
        environment: 'ENVIRONMENT_ALL',
      })
    );
    expect(all.description).toBe('Sends the Digital Experience scorecard of checkout-web by email');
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
  describe('delivery channels', () => {
    const SLACK_V2 = {
      connectorId: 'slack-connector-1',
      connectorTypeId: '.slack2',
      channel: 'C0123456789',
    } as const;

    it('emails only by default, with the PDF attached', () => {
      const parsed = render();

      expect(stepNames(parsed)).toEqual(['scorecard', 'scorecard_pdf', 'send_email']);
    });

    it('posts the summary and uploads the PDF to a Slack (v2) channel', () => {
      const parsed = render({ connectorId: undefined, recipients: undefined, slack: SLACK_V2 });

      expect(parsed.description).toBe(
        'Sends the Digital Experience scorecard of checkout-web by Slack'
      );
      expect(parsed.steps.slice(2)).toEqual([
        {
          name: 'send_slack_message',
          type: 'slack2.sendMessage',
          if: '${{ steps.scorecard.output.should_send == true }}',
          'connector-id': 'slack-connector-1',
          with: {
            channel: 'C0123456789',
            text: '{{ steps.scorecard.output.slack_summary }}',
          },
        },
        {
          name: 'send_slack_pdf',
          type: 'slack2.uploadFile',
          if: "${{ steps.scorecard.output.should_send == true and steps.scorecard_pdf.output.detail != 'omitted' }}",
          'connector-id': 'slack-connector-1',
          with: {
            channel: 'C0123456789',
            filename: '${{ steps.scorecard_pdf.output.attachments[0].filename }}',
            content: '${{ steps.scorecard_pdf.output.attachments[0].content }}',
            encoding: 'base64',
          },
        },
      ]);
    });

    it('only posts the summary through a Slack (v2) connector that cannot upload a file', () => {
      const parsed = render({
        connectorId: undefined,
        recipients: undefined,
        slack: { ...SLACK_V2, channel: '#general', attachesPdf: false },
      });

      expect(stepNames(parsed)).toEqual(['scorecard', 'send_slack_message']);
      expect(parsed.steps.slice(1)).toEqual([
        {
          name: 'send_slack_message',
          type: 'slack2.sendMessage',
          if: '${{ steps.scorecard.output.should_send == true }}',
          'connector-id': 'slack-connector-1',
          with: {
            channel: '#general',
            text: '{{ steps.scorecard.output.slack_summary }}',
          },
        },
      ]);
    });

    it('posts the summary to a channel ID or a channel name of the Slack API connector', () => {
      const byId = render({
        connectorId: undefined,
        recipients: undefined,
        slack: {
          connectorId: 'slack-api-1',
          connectorTypeId: '.slack_api',
          channel: 'C0123456789',
        },
      });
      const byName = render({
        connectorId: undefined,
        recipients: undefined,
        slack: { connectorId: 'slack-api-1', connectorTypeId: '.slack_api', channel: '#web-perf' },
      });

      expect(byId.steps[1]).toEqual({
        name: 'send_slack',
        type: 'slack_api.postMessage',
        if: '${{ steps.scorecard.output.should_send == true }}',
        'connector-id': 'slack-api-1',
        with: {
          channelIds: ['C0123456789'],
          text: '{{ steps.scorecard.output.slack_summary }}',
        },
      });
      expect(byName.steps[1].with).toEqual({
        channelNames: ['#web-perf'],
        text: '{{ steps.scorecard.output.slack_summary }}',
      });
    });

    it('posts the summary through a Slack webhook connector, which has no channel', () => {
      const parsed = render({
        connectorId: undefined,
        recipients: undefined,
        slack: { connectorId: 'slack-webhook-1', connectorTypeId: '.slack' },
      });

      expect(parsed.steps.slice(1)).toEqual([
        {
          name: 'send_slack',
          type: 'slack',
          if: '${{ steps.scorecard.output.should_send == true }}',
          'connector-id': 'slack-webhook-1',
          with: { message: '{{ steps.scorecard.output.slack_summary }}' },
        },
      ]);
    });

    it('posts the summary to Microsoft Teams, which takes a message and no file', () => {
      const parsed = render({
        connectorId: undefined,
        recipients: undefined,
        teams: { connectorId: 'teams-connector-1' },
      });

      expect(parsed.description).toBe(
        'Sends the Digital Experience scorecard of checkout-web by Microsoft Teams'
      );
      expect(parsed.steps.slice(1)).toEqual([
        {
          name: 'send_teams',
          type: 'teams',
          if: '${{ steps.scorecard.output.should_send == true }}',
          'connector-id': 'teams-connector-1',
          with: { message: '{{ steps.scorecard.output.teams_summary }}' },
        },
      ]);
    });

    it('delivers to every selected channel, email first and Teams last', () => {
      const parsed = render({ slack: SLACK_V2, teams: { connectorId: 'teams-connector-1' } });

      expect(parsed.description).toBe(
        'Sends the Digital Experience scorecard of checkout-web by email, Slack and Microsoft Teams'
      );
      expect(stepNames(parsed)).toEqual([
        'scorecard',
        'scorecard_pdf',
        'send_email',
        'send_slack_message',
        'send_slack_pdf',
        'send_teams',
      ]);
    });

    it('sends no email when there is a connector but no recipient', () => {
      const parsed = render({ recipients: [], teams: { connectorId: 'teams-connector-1' } });

      expect(stepNames(parsed)).toEqual(['scorecard', 'send_teams']);
    });

    describe('the PDF step', () => {
      const noEmail = { connectorId: undefined, recipients: undefined } as const;

      it.each([
        ['an email', {}],
        ['a Slack (v2) connector that uploads it', { ...noEmail, slack: SLACK_V2 }],
      ])('is rendered for %s', (_, values) => {
        expect(stepNames(render(values))).toContain('scorecard_pdf');
      });

      it.each([
        [
          'a Slack (v2) connector of the Elastic Slack app',
          { slack: { ...SLACK_V2, attachesPdf: false as const } },
        ],
        [
          'a Slack API connector',
          { slack: { connectorId: 'slack-api-1', connectorTypeId: '.slack_api' as const } },
        ],
        [
          'a Slack webhook connector',
          { slack: { connectorId: 'slack-webhook-1', connectorTypeId: '.slack' as const } },
        ],
        ['Microsoft Teams', { teams: { connectorId: 'teams-connector-1' } }],
      ])('is left out when %s is the only channel, as nothing reads it', (_, values) => {
        expect(stepNames(render({ ...noEmail, ...values }))).not.toContain('scorecard_pdf');
      });

      it('is rendered once, before the steps that read it', () => {
        const parsed = render({ slack: SLACK_V2, teams: { connectorId: 'teams-connector-1' } });

        expect(stepNames(parsed).filter((name) => name === 'scorecard_pdf')).toHaveLength(1);
        expect(stepNames(parsed).indexOf('scorecard_pdf')).toBe(1);
        expect(parsed.steps[1].with.time_zone).toBe('UTC');
      });
    });

    it('keeps a channel with YAML special characters in its own scalar', () => {
      const parsed = render({
        slack: { ...SLACK_V2, channel: 'C1\nsteps: []' },
      });

      expect(parsed.steps).toHaveLength(5);
      expect(parsed.steps[3].with.channel).toBe('C1\nsteps: []');
    });
  });
  describe('sending only on a regression', () => {
    it('does not ask for it by default', () => {
      expect(render().steps[0].with.only_on_regression).toBe(false);
    });

    it('asks the scorecard step for it', () => {
      expect(render({ onlyOnRegression: true }).steps[0].with.only_on_regression).toBe(true);
    });

    it('holds back the PDF and every delivery step on the answer of the scorecard step', () => {
      const parsed = render({
        slack: { connectorId: 'slack-connector-1', connectorTypeId: '.slack2', channel: 'C1' },
        teams: { connectorId: 'teams-connector-1' },
        onlyOnRegression: true,
      });

      expect(stepNames(parsed)).toEqual([
        'scorecard',
        'scorecard_pdf',
        'send_email',
        'send_slack_message',
        'send_slack_pdf',
        'send_teams',
      ]);
      const [scorecard, ...gated] = parsed.steps as Array<{ name: string; if?: string }>;
      expect(scorecard.if).toBeUndefined();
      expect(
        gated.map(({ name, if: condition }) => [
          name,
          condition?.startsWith('${{ steps.scorecard.output.should_send == true'),
        ])
      ).toEqual(gated.map(({ name }) => [name, true]));
    });

    it('uploads the PDF to Slack only when there is one, as the email goes without it when over the size limit', () => {
      const parsed = render({
        slack: { connectorId: 'slack-connector-1', connectorTypeId: '.slack2', channel: 'C1' },
      });

      const upload = (parsed.steps as Array<{ name: string; if?: string }>).find(
        ({ name }) => name === 'send_slack_pdf'
      );
      expect(upload?.if).toBe(
        "${{ steps.scorecard.output.should_send == true and steps.scorecard_pdf.output.detail != 'omitted' }}"
      );
    });
  });
});
