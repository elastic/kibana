/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sloCreateWireSchema } from '../wire_schema';
import { getCreateConfirmationMessage } from './confirmation_message';

const toParams = (overrides: Record<string, unknown> = {}) =>
  sloCreateWireSchema.parse({
    name: 'Admin console availability',
    description: 'Admin console requests without a 5xx response',
    indicator: {
      type: 'sli.kql.custom',
      params: {
        index: 'kbn-data-forge-fake_stack.admin-console-*',
        good: 'http.response.status_code < 500',
        total: '',
        filter: 'labels.env: prod',
        timestampField: '@timestamp',
      },
    },
    timeWindow: { duration: '7d', type: 'rolling' },
    budgetingMethod: 'occurrences',
    objective: { target: 0.995 },
    groupBy: ['host.name', 'url.path'],
    tags: ['admin-console', 'availability'],
    ...overrides,
  });

describe('getCreateConfirmationMessage', () => {
  it('summarizes the SLO definition', () => {
    expect(getCreateConfirmationMessage(toParams())).toMatchInlineSnapshot(`
      "**Admin console availability**

      Admin console requests without a 5xx response

      - **Indicator:** Custom Query
      - **Index:** \` kbn-data-forge-fake_stack.admin-console-* \`
      - **Good events:** \` http.response.status_code < 500 \`
      - **Total events:** All events
      - **Filter:** \` labels.env: prod \`
      - **Objective:** 99.5%
      - **Time window:** 7 days rolling
      - **Budgeting method:** Occurrences
      - **Group by:** \` host.name \`, \` url.path \`
      - **Tags:** \` admin-console \`, \` availability \`"
    `);
  });

  it('describes a calendar aligned window budgeted with timeslices', () => {
    const message = getCreateConfirmationMessage(
      toParams({
        timeWindow: { duration: '1M', type: 'calendarAligned' },
        budgetingMethod: 'timeslices',
        objective: { target: 0.99, timesliceTarget: 0.95, timesliceWindow: '5m' },
      })
    );

    expect(message).toContain('- **Time window:** 1 month calendar aligned');
    expect(message).toContain(
      '- **Budgeting method:** Timeslices of 5 minutes, 95% good per slice'
    );
  });

  it('describes the APM service of an APM indicator', () => {
    const message = getCreateConfirmationMessage(
      toParams({
        indicator: {
          type: 'sli.apm.transactionErrorRate',
          params: {
            service: 'checkout',
            environment: 'production',
            transactionType: 'request',
            transactionName: '*',
            index: 'metrics-apm*',
          },
        },
      })
    );

    expect(message).toContain('- **Indicator:** APM availability');
    expect(message).toContain('- **Service:** ` checkout `');
    expect(message).not.toContain('Good events');
  });

  it('renders the name, description and queries as text, never as markdown', () => {
    const message = getCreateConfirmationMessage(
      toParams({
        name: '[click](https://example.com) **now**',
        description: '![image](https://example.com/x.png)',
        indicator: {
          type: 'sli.kql.custom',
          params: {
            index: 'logs-*',
            good: 'message: `ok`',
            total: '',
            timestampField: '@timestamp',
          },
        },
      })
    );

    expect(message).toContain('**\\[click\\]\\(https://example\\.com\\) \\*\\*now\\*\\***');
    expect(message).toContain('\\!\\[image\\]\\(https://example\\.com/x\\.png\\)');
    expect(message).toContain('- **Good events:** `` message: `ok` ``');
  });

  it('shows an invalid duration as is', () => {
    const message = getCreateConfirmationMessage(
      toParams({ timeWindow: { duration: '7x', type: 'rolling' } })
    );

    expect(message).toContain('- **Time window:** ` 7x ` rolling');
  });
});
