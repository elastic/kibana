/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chartsPack } from '@elastic/isomer-primitives-charts';
import type { EvidenceChart } from '@kbn/agentic-investigations-impact';
import { createKibanaIsomerRuntime } from '@kbn/isomer';
import { componentsPack } from '@kbn/isomer-components';
import { buildInvestigationComposition } from './investigation_composition';
import type { NotifiableInvestigation } from './types';
import type { SlackBlock } from './investigation_slack_message';
import { renderInvestigationSlackMessage } from './investigation_slack_message';

const runtime = createKibanaIsomerRuntime({ packs: [componentsPack, chartsPack] });

const URL = 'https://kibana.example.com/app/nightshift?investigationId=inv-1';

const completed = (overrides: Partial<NotifiableInvestigation> = {}): NotifiableInvestigation => ({
  investigation_id: 'inv-1',
  title: 'Checkout latency spike',
  severity: 'high',
  summary: 'p99 latency on checkout rose after the 14:02 deploy of payments-api.',
  verdict: 'Connection pool exhausted.\n\n- It started after the deploy.\n- Nothing was ruled out.',
  impact: { summary: 'Checkout errors for 12% of users.', entities: [{ name: 'checkout' }] },
  hypotheses: [
    {
      candidate: 'payments-api leaks connections',
      confidence: 0.86,
      status: 'confirmed',
      reason: '**Tested:** pool stats. **Result:** pool hit its max at 14:03.',
    },
  ],
  ...overrides,
});

type Message = Awaited<ReturnType<typeof renderInvestigationSlackMessage>>;

const render = (
  params: Partial<Parameters<typeof renderInvestigationSlackMessage>[0]> = {}
): Promise<Message> =>
  renderInvestigationSlackMessage({ runtime, investigation: completed(), url: URL, ...params });

const sectionTitles = ({ blocks }: Message): string[] =>
  blocks
    .filter(({ type }) => type === 'container')
    .map((block) => (block.title as { text: string }).text);

const FRAME_TYPES = ['header', 'context', 'container', 'divider', 'actions'];

const leadsOf = ({ blocks }: Message): string =>
  JSON.stringify(blocks.filter((block) => !FRAME_TYPES.includes(block.type)));

const detailsOf = ({ blocks }: Message): string =>
  JSON.stringify(blocks.find(({ type }) => type === 'container'));

const MINUTE = 60_000;
const START = Date.parse('2026-11-03T14:00:00Z');

const ERROR_RATE: EvidenceChart = {
  type: 'line',
  title: 'Checkout error rate',
  x_axis: { type: 'time' },
  y_axis: { label: 'Error rate', unit: 'percent' },
  series: [
    {
      name: 'checkout',
      points: [1, 1, 12, 14, 9].map((y, index) => ({
        x: new Date(START + index * 5 * MINUTE).toISOString(),
        y,
      })),
    },
  ],
};

const withChart = (chart: Partial<EvidenceChart> = {}): NotifiableInvestigation =>
  completed({
    impact: { summary: 'Checkout errors for 12% of users.', chart: { ...ERROR_RATE, ...chart } },
  });

const chartIndex = (blocks: SlackBlock[]): number =>
  blocks.findIndex(({ type }) => type === 'data_visualization');

describe('renderInvestigationSlackMessage', () => {
  it('draws the impact chart natively between the leads and the conclusion, outside the details', async () => {
    const { blocks, withoutNativeBlocks } = await render({ investigation: withChart() });
    const chart = chartIndex(blocks);
    const container = blocks.findIndex(({ type }) => type === 'container');

    expect(chart).toBeGreaterThan(-1);
    expect(chart).toBeLessThan(container);
    expect(JSON.stringify(blocks.slice(0, chart))).toContain('Checkout errors for 12% of users.');
    expect(JSON.stringify(blocks.slice(chart + 1, container))).toContain('Conclusion');
    expect(blocks[chart]).toEqual({
      type: 'data_visualization',
      title: 'Checkout error rate',
      chart: {
        type: 'line',
        series: [
          {
            name: 'checkout',
            data: [
              { label: '14:00', value: 1 },
              { label: '14:05', value: 1 },
              { label: '14:10', value: 12 },
              { label: '14:15', value: 14 },
              { label: '14:20', value: 9 },
            ],
          },
        ],
        axis_config: {
          categories: ['14:00', '14:05', '14:10', '14:15', '14:20'],
          x_label: 'Nov 3, UTC',
          y_label: 'Error rate (%)',
        },
      },
    });
    expect(withoutNativeBlocks?.map(({ type }) => type)).toEqual(
      blocks.flatMap(({ type }) => (type === 'data_visualization' ? ['rich_text', 'table'] : type))
    );
    expect(withoutNativeBlocks?.find(({ type }) => type === 'container')).toMatchObject({
      width: 'full',
      default_collapsed: true,
    });
  });

  it('follows the impact chart with the entity charts, merged when they share a metric, and counts the charts past two', async () => {
    const entities = Array.from({ length: 30 }, (_, index) => ({
      name: `svc-${index}`,
      chart: { ...ERROR_RATE, title: 'Error rate' },
    }));
    const { blocks } = await render({
      investigation: completed({ impact: { chart: ERROR_RATE, entities } }),
    });
    const charts = blocks.filter(({ type }) => type === 'data_visualization');

    expect(charts.map(({ title }) => title)).toEqual(['Checkout error rate', 'Error rate']);
    expect(charts[1].chart).toMatchObject({
      series: expect.arrayContaining([expect.objectContaining({ name: 'svc-0' })]),
    });
    expect(JSON.stringify(blocks)).toContain('+2 more charts in the investigation');
    expect(blocks.length).toBeLessThanOrEqual(50);
  });

  it('heads the chart with its title where it is drawn, and not again on Slack', async () => {
    const { blocks } = await render({ investigation: withChart() });
    const composition = buildInvestigationComposition({ investigation: withChart(), url: URL });

    expect(runtime.surfaces.html.render(composition).html).toMatch(
      /<h\d[^>]*>Checkout error rate</
    );
    expect(JSON.stringify(blocks.filter(({ type }) => type === 'header'))).not.toContain(
      'Checkout error rate'
    );
  });

  it('sends a stacked bar chart to Slack as lines, and keeps the stacked bars where it is drawn', async () => {
    const at = (index: number) => new Date(START + index * 5 * MINUTE).toISOString();
    const stacked = withChart({
      type: 'bar',
      stacked: true,
      series: [
        { name: 'Succeeded', points: [40, 41, 30].map((y, index) => ({ x: at(index), y })) },
        { name: 'Timed out', points: [0, 1, 9].map((y, index) => ({ x: at(index), y })) },
      ],
    });
    const { blocks } = await render({ investigation: stacked });
    const composition = buildInvestigationComposition({ investigation: stacked, url: URL });

    expect(blocks[chartIndex(blocks)]).toMatchObject({
      chart: { type: 'line', series: [{ name: 'Succeeded' }, { name: 'Timed out' }] },
    });
    expect(
      runtime.surfaces.html.render(composition).html.match(/chartsScene-summary"/g)
    ).toHaveLength(1);
  });

  it('lists the chart annotations right under it', async () => {
    const { blocks } = await render({
      investigation: withChart({
        annotations: [{ x: '2026-11-03T14:08:00Z', label: 'checkout v2.14.3 deploy' }],
      }),
    });

    expect(blocks[chartIndex(blocks) + 1]).toEqual({
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_list',
          style: 'bullet',
          elements: [
            {
              type: 'rich_text_section',
              elements: [
                { type: 'text', text: 'checkout v2.14.3 deploy', style: { bold: true } },
                { type: 'text', text: ' · Nov 3, 14:08 UTC' },
              ],
            },
          ],
        },
      ],
    });
  });

  it('posts the table rather than fill a point one series misses', async () => {
    const at = (minutes: number) => new Date(START + minutes * MINUTE).toISOString();
    const { blocks } = await render({
      investigation: withChart({
        series: [
          { name: 'checkout', points: [0, 5, 10].map((minutes) => ({ x: at(minutes), y: 1 })) },
          { name: 'payments', points: [0, 10].map((minutes) => ({ x: at(minutes), y: 3 })) },
        ],
      }),
    });

    expect(chartIndex(blocks)).toBe(-1);
    expect(blocks.some(({ type }) => type === 'table')).toBe(true);
    expect(JSON.stringify(blocks)).not.toContain('points is missing');
  });

  describe('a chart that fits no Slack table', () => {
    const chartOf = (count: number, xOf: (index: number) => string, type: 'time' | 'category') => ({
      ...ERROR_RATE,
      x_axis: { type },
      series: [{ name: 'a', points: Array.from({ length: count }, (_, y) => ({ x: xOf(y), y })) }],
    });
    const minutes = (count: number) =>
      chartOf(count, (index) => new Date(START + index * MINUTE).toISOString(), 'time');
    const longLabels = (count: number) =>
      chartOf(count, (index) => `${index}`.padEnd(120, 'x'), 'category');
    const typesOf = (blocks: SlackBlock[] = []) =>
      blocks.map(({ type }) => type).filter((type) => type.match(/data_visualization|table/));

    it('is counted, and leaves the other chart in place', async () => {
      const { blocks, withoutNativeBlocks } = await render({
        investigation: completed({
          impact: { chart: minutes(100), entities: [{ name: 'svc', chart: ERROR_RATE }] },
        }),
      });

      expect(typesOf(blocks)).toEqual(['data_visualization', 'data_visualization']);
      expect(typesOf(withoutNativeBlocks)).toEqual(['table']);
      expect(JSON.stringify(withoutNativeBlocks)).toContain('+1 more chart in the investigation');
      expect(JSON.stringify(withoutNativeBlocks)).not.toContain('14:59');
    });

    it('is counted when the first chart leaves too little room for its table', async () => {
      const { blocks } = await render({
        investigation: completed({
          impact: { chart: longLabels(70), entities: [{ name: 'svc', chart: longLabels(20) }] },
        }),
      });

      expect(typesOf(blocks)).toEqual(['table']);
      expect(JSON.stringify(blocks)).toContain('+1 more chart in the investigation');
    });

    it('is counted without "more" when no chart is shown', async () => {
      const { withoutNativeBlocks } = await render({
        investigation: completed({ impact: { chart: minutes(100) } }),
      });

      expect(typesOf(withoutNativeBlocks)).toEqual([]);
      expect(JSON.stringify(withoutNativeBlocks)).toContain('"1 chart in the investigation');
    });
  });

  it('heads each lead sentence, and folds the rest into one closed full-width card', async () => {
    const message = await render({ automationName: 'Prod critical alerts' });
    const { blocks } = message;
    const container = blocks.findIndex(({ type }) => type === 'container');

    expect(blocks.slice(0, 3).map(({ type }) => type)).toEqual(['header', 'rich_text', 'context']);
    expect(blocks.slice(container).map(({ type }) => type)).toEqual(['container', 'actions']);
    expect(sectionTitles(message)).toEqual(['Investigation details']);
    expect(blocks[container]).toMatchObject({
      is_collapsible: true,
      default_collapsed: true,
      width: 'full',
    });
    expect(blocks[1]).toMatchObject({
      elements: [{ elements: [{ type: 'tag', text: 'High', color: 'orange' }] }],
    });
    expect(blocks[2]).toMatchObject({ elements: [{ text: 'Automation: Prod critical alerts' }] });
    expect(blocks.at(-1)).toMatchObject({
      elements: [{ type: 'button', text: { text: 'Open investigation' }, url: URL }],
    });
    expect(JSON.stringify(blocks)).not.toContain('payments-api leaks connections');
    expect(
      blocks
        .slice(3, container)
        .filter(({ type }) => type === 'header')
        .map((block) => ({ text: (block.text as { text: string }).text, level: block.level }))
    ).toEqual([
      { text: 'What happened', level: 2 },
      { text: 'Impact', level: 2 },
      { text: 'Conclusion', level: 2 },
    ]);
    const leads = leadsOf(message);
    expect(leads).toContain('Connection pool exhausted.');
    expect(leads).not.toContain('It started after the deploy');
    expect(detailsOf(message)).toContain('It started after the deploy');
  });

  it('keeps only the first sentence of a finding visible, stripping any list marker first', async () => {
    const summary = '1. The pool saturated. '.concat('The pool saturated. '.repeat(39)).trim();
    const message = await render({ investigation: completed({ summary }) });
    const leads = leadsOf(message);

    expect(leads).not.toContain('"1."');
    expect(leads.match(/The pool saturated\./g)).toHaveLength(1);
    expect(detailsOf(message)).toContain('The pool saturated.');
  });

  it('does not repeat a lead that another finding already states', async () => {
    const message = await render({
      investigation: completed({
        summary: 'Connection pool exhausted.',
        verdict: 'Connection pool exhausted. More detail follows.',
      }),
    });

    expect(leadsOf(message).match(/Connection pool exhausted\./g)).toHaveLength(1);
    expect(detailsOf(message)).toContain('More detail follows.');
  });

  it('quotes the conclusion lead, keeps a conclusion list together, and renders markdown in leads and details', async () => {
    const message = await render({
      investigation: completed({
        verdict:
          'Connection pool exhausted.\n\n- **Tested:** pool stats.\n- Nothing was ruled out.',
      }),
    });
    const { blocks, text } = message;
    const json = JSON.stringify(blocks);

    expect(leadsOf(message)).toContain('rich_text_quote');
    expect(detailsOf(message)).not.toContain('rich_text_quote');
    expect(json).toContain('rich_text_list');
    expect(json).toContain('"text":"Tested:","style":{"bold":true}');
    expect(json).not.toContain('- **Tested');
    expect(json).not.toContain('**');
    expect(text).toContain('Open investigation: ' + URL);
  });

  it('counts the proposed actions in the summary without listing them', async () => {
    const recommendations = [
      { title: 'Raise the pool limit' },
      { title: 'Page the payments team', confidence: 'low' as const },
      { title: 'Roll back payments-api to v1.41', confidence: 'high' as const },
      { title: 'Add a pool alert', confidence: 'medium' as const },
    ];
    const blocks = JSON.stringify(
      (await render({ investigation: completed({ recommendations }) })).blocks
    );

    expect(blocks).toContain('4 actions need review');
    expect(blocks).not.toContain('Proposed actions');
    expect(blocks).not.toContain('Roll back payments-api to v1.41');
  });

  it('says when the summary was last updated, and only calls it finished once it is', async () => {
    const updatedAt = '2026-11-03T14:30:00Z';
    const contextOf = async (inProgress: boolean) =>
      JSON.stringify(
        (
          await render({
            investigation: completed({ updated_at: updatedAt, in_progress: inProgress }),
          })
        ).blocks.find(({ type }) => type === 'context')
      );

    expect(await contextOf(false)).toContain('Finished');
    expect(await contextOf(true)).toContain('Updated');
    expect(await contextOf(true)).not.toContain('Finished');
  });

  it('calls a completed message finished while the run that sends it is still in progress', async () => {
    const { blocks } = await render({
      investigation: completed({ updated_at: '2026-11-03T14:30:00Z', in_progress: true }),
      phase: 'completed',
    });
    const context = JSON.stringify(blocks.find(({ type }) => type === 'context'));

    expect(context).toContain('Finished');
    expect(context).not.toContain('Updated');
  });

  it('keeps the affected entities when the impact text is long', async () => {
    const summary = `Checkout failed. ${'Orders were rejected after the deploy. '.repeat(60)}`;
    const message = await render({
      investigation: completed({ impact: { summary, entities: [{ name: 'checkout' }] } }),
    });

    expect(detailsOf(message)).toContain('checkout');
    expect(detailsOf(message)).toContain('Affected');
  });

  it('names the trigger beside the time in the summary, with the emoji for its icon beside its type', async () => {
    const message = await render({
      investigation: completed({
        trigger: { type: 'alert', title: 'Checkout latency', automated: true },
      }),
    });

    expect(JSON.stringify(message.blocks[2])).toContain(
      'Trigger (automated)  ·  ⚠️ Alert: Checkout latency'
    );
  });

  it('puts what the impact chart shows in the details', async () => {
    const description = 'Errors began with the 14:02 deploy.';
    const investigation = completed({
      impact: { summary: 'Checkout errors for 12% of users.', description },
    });

    expect(detailsOf(await render({ investigation }))).toContain(description);
  });

  it('lists the affected entities with their descriptions when any has one', async () => {
    const message = await render({
      investigation: completed({
        impact: {
          summary: 'Checkout failed. Orders were rejected.',
          entities: [
            { name: 'checkout', description: 'p99 rose to **2s**.' },
            { name: 'payments' },
          ],
        },
      }),
    });
    const details = detailsOf(message);

    expect(details).toContain('"type":"rich_text_list","style":"bullet"');
    expect(details).toContain('p99 rose to ');
    expect(details).toContain('payments');
  });

  it("leaves a Markdown table out of an affected entity's one-line description", async () => {
    const details = detailsOf(
      await render({
        investigation: completed({
          impact: {
            summary: 'Checkout failed.',
            entities: [
              {
                name: 'payments',
                description:
                  'Calls fail while each pod restarts:\n\n| Restart | Failed |\n| --- | --- |\n| 1 | 212 |',
              },
            ],
          },
        }),
      })
    );

    expect(details).toContain('Calls fail while each pod restarts.');
    expect(details).not.toContain('| Restart');
  });

  it('renders an entity whose description is only a table', async () => {
    const details = detailsOf(
      await render({
        investigation: completed({
          impact: {
            summary: 'Checkout failed.',
            entities: [{ name: 'payments', description: '| Restart |\n| --- |\n| 1 |' }],
          },
        }),
      })
    );

    expect(details).toContain('payments');
    expect(details).not.toContain('Restart');
  });

  it('cuts a long table between rows', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => `| 14:${index} | ${'x'.repeat(30)} |`);
    const details = detailsOf(
      await render({
        investigation: completed({
          impact: {
            summary: 'Checkout failed.',
            description: ['| Time | Error |', '| --- | --- |', ...rows].join('\n'),
          },
        }),
      })
    );

    expect(details).toContain('14:5');
    expect(details).not.toContain('14:59');
    expect(details).not.toContain('x…');
  });

  it('leads the impact with what its chart shows, or who is affected, when it has no summary', async () => {
    const entities = [{ name: 'checkout' }, { name: 'payments' }];
    const described = await render({
      investigation: completed({
        impact: { description: 'Errors hit 14%. They fell after the rollback.', entities },
      }),
    });
    const named = await render({
      investigation: completed({ impact: { entities }, summary: 'It broke.', verdict: undefined }),
    });

    expect(leadsOf(described)).toContain('Errors hit 14%.');
    expect(detailsOf(described)).toContain('They fell after the rollback.');
    expect(leadsOf(named)).toContain('Affected:');
    expect(leadsOf(named)).toContain('payments');
    expect(sectionTitles(named)).toEqual([]);
  });

  it('caps the impact entities', async () => {
    const entities = Array.from({ length: 8 }, (_, index) => ({ name: `svc-${index}` }));
    const json = JSON.stringify(
      (await render({ investigation: completed({ impact: { entities } }) })).blocks
    );

    expect(json).toContain('svc-4');
    expect(json).not.toContain('svc-5');
    expect(json).toContain('+3 more');
  });

  it('leaves out sections without data', async () => {
    const message = await render({
      investigation: completed({
        summary: undefined,
        impact: undefined,
        verdict: undefined,
        hypotheses: undefined,
        severity: undefined,
      }),
    });

    expect(message.blocks.map(({ type }) => type)).toEqual(['header', 'actions']);
  });

  it('clamps overlong inputs and keeps the fallback text under the Slack limit', async () => {
    const long = 'w'.repeat(1500);
    const { blocks, text } = await render({
      automationName: 'a'.repeat(1000),
      investigation: completed({
        title: 'x'.repeat(500),
        summary: long,
        verdict: long,
        impact: { summary: long, entities: [{ name: 'checkout' }] },
        hypotheses: [0, 1, 2, 3].map((index) => ({
          candidate: `candidate ${index}`,
          confidence: 0.9,
          status: 'confirmed' as const,
          reason: 'r'.repeat(600),
        })),
      }),
    });

    expect((blocks[0].text as { text: string }).text.length).toBeLessThanOrEqual(200);
    const context = blocks.find(({ type }) => type === 'context');
    expect((context?.elements as Array<{ text: string }>)[0].text.length).toBeLessThan(600);
    expect(blocks.length).toBeLessThanOrEqual(50);
    expect(text.length).toBeLessThanOrEqual(4000);
  });

  it('shows time tags in the findings as readable UTC times', async () => {
    const tag = '<time datetime="2026-08-09T14:02:00Z"></time>';
    const message = await render({
      investigation: completed({
        summary: `p99 latency on checkout rose after the deploy at ${tag}.`,
        verdict: `Connection pool exhausted. It filled up at ${tag}.`,
        impact: {
          summary: `Checkout errors for 12% of users from ${tag}.`,
          entities: [{ name: 'checkout', description: `Failed at ${tag}.` }],
        },
      }),
    });
    const output = JSON.stringify(message);

    expect(output).not.toContain('<time');
    expect(output).not.toContain('&lt;time');
    expect(leadsOf(message)).toContain('after the deploy at Aug 9');
    expect(detailsOf(message)).toContain('Failed at Aug 9');
    expect(output.match(/Aug 9(, 2026)?, 14:02 UTC/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('does not let agent text broadcast or link through Slack control sequences', async () => {
    const hostile = '<!channel> <!here> <https://evil.example|click> &amp;';
    const { blocks, text } = await render({
      automationName: hostile,
      investigation: completed({
        title: hostile,
        summary: hostile,
        verdict: hostile,
        impact: { summary: hostile, entities: [{ name: hostile }] },
        hypotheses: [{ candidate: hostile, confidence: 0.9, status: 'confirmed', reason: hostile }],
      }),
    });
    // Only mrkdwn parses control sequences; plain_text and rich_text elements are literal.
    const mrkdwn = JSON.stringify(blocks).match(/"type":"mrkdwn","text":"[^"]*"/g) ?? [];

    expect(mrkdwn.length).toBeGreaterThan(0);
    for (const rendered of [...mrkdwn, text]) {
      expect(rendered).not.toContain('<!channel>');
      expect(rendered).not.toContain('<!here>');
      expect(rendered).not.toContain('<https://evil.example|click>');
    }
    expect(text).toContain('&lt;!channel&gt;');
  });

  it('announces a started investigation without findings', async () => {
    const { blocks } = await render({
      investigation: completed({ verdict: 'Not yet' }),
      phase: 'started',
      automationName: 'Alerts',
    });

    expect(blocks.map(({ type }) => type)).toEqual(['header', 'context', 'actions']);
    expect(JSON.stringify(blocks)).toContain('Investigating…');
    expect(JSON.stringify(blocks)).toContain('Automation: Alerts');
    expect(JSON.stringify(blocks)).not.toContain('Not yet');
  });

  it.each([
    { phase: 'failed' as const, reason: 'Agent timed out', expected: 'Agent timed out' },
    { phase: 'timed_out' as const, reason: ' \n ', expected: 'Investigation timed out' },
  ])('reports $phase outcome', async ({ phase, reason, expected }) => {
    const message = await render({
      investigation: completed({ error: '  ' }),
      phase,
      reason,
    });

    expect(JSON.stringify(message.blocks[1])).toContain('⚠️');
    expect(sectionTitles(message)).toEqual(['What went wrong']);
    expect(message.text).toContain(expected);
  });
});
