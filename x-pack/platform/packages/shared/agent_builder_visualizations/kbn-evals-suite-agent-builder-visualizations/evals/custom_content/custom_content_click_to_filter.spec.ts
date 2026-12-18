/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/evals';
import { evaluate } from '../../src/evaluate';
import { CUSTOM_CONTENT_CLICK_TO_FILTER_EXAMPLES } from './datasets/custom_content_click_to_filter';

evaluate.describe(
  'Agent Builder Visualizations - Custom Content Click To Filter',
  { tag: tags.serverless.search },
  () => {
    evaluate.beforeAll(async ({ fetch }) => {
      await fetch('/api/sample_data/logs', { method: 'POST', version: '2023-10-31' });
    });

    evaluate(
      'makes custom content panels filter the dashboard on click',
      async ({ evaluateCustomContentDataset }) => {
        await evaluateCustomContentDataset({
          dataset: {
            name: 'agent builder visualizations: custom content click to filter',
            description:
              'Custom panels over kibana_sample_data_logs whose hosts filter the dashboard on click, asked for in a new panel, as a follow-up in the same chat, through "Refine with chat" on an existing panel (one with a plain grouping column, one with an aliased one), and on a dashboard, plus a panel that was not asked for it. Scored from the stored panel rendered with its data: a filter button on a column the query groups by as it is, with values from the rows, buttons that show the value, and no click action where none was asked for.',
            examples: CUSTOM_CONTENT_CLICK_TO_FILTER_EXAMPLES,
          },
        });
      }
    );
  }
);
