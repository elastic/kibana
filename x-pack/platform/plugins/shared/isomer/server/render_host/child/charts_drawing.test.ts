/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import { gridExamples } from '@elastic/isomer-primitives-charts';
import { createRuntime } from '../../create_runtime';
import { describeVocabulary } from '../../vocabulary';
import { type ChartsDrawing, createChartsDrawing } from './charts_drawing';

const composition: Composition = { type: 'view', body: [gridExamples[0].node] };

/** The size of each chart Elastic Charts drew, from its root's inline style. */
const chartSizes = (html: string) =>
  [...html.matchAll(/class="echChart" style="width:(\d+)px;height:(\d+)px"/g)].map(
    ([, width, height]) => [Number(width), Number(height)]
  );

describe('createChartsDrawing', () => {
  let drawing: ChartsDrawing;

  beforeAll(() => {
    drawing = createChartsDrawing();
  });

  afterAll(() => drawing.close());

  it('draws html with Elastic Charts, each chart at the size its grid panel gives it', async () => {
    const html = await drawing.drawHtml(composition);
    expect(html).toContain('.echChart');
    const [metric, xy] = chartSizes(html);
    expect(xy[0]).toBeGreaterThan(metric[0] * 2);
  });

  it('draws a PNG at the page width and scale it is asked for', async () => {
    const png = await drawing.drawPng(composition, { width: 800, scale: 2 });
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(1600);
  });

  it('draws a PDF', async () => {
    const pdf = await drawing.drawPdf(composition, { metadata: { title: 'Web traffic' } });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it("composes in the vocabulary of the plugin's runtime, pack for pack", async () => {
    expect(describeVocabulary(drawing.runtime)).toEqual(describeVocabulary(await createRuntime()));
  });
});
