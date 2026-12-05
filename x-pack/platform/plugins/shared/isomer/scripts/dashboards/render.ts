/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The dashboard demo: each converted Kibana sample dashboard as an official `grid` of its panels, drawn on Kibana's
// server through the isomer plugin's own render process (`createRenderHost`).
//
// node x-pack/platform/plugins/shared/isomer/scripts/render_dashboards.js \
//   --exports <dir of <dashboard>.json and reference PNGs> --out <dir> [--geometry <world countries GeoJSON>] \
//   [--compare] [dashboard ...]
//
// Writes per dashboard <out>/<dashboard>.html, self-contained with its fonts, and <out>/<dashboard>.png, the
// `snapshot` surface at 2x. With --compare, also diffs every drawn panel against its Lens reference.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Composition } from '@elastic/isomer-sdk';
import {
  gridReadingOrder,
  type GridNode,
  type GridPanel,
  type UnsupportedNode,
} from '@elastic/isomer-primitives-charts';
import { fromRoot } from '@kbn/repo-info';
import type { MapGeometry } from '@kbn/isomer-primitives-maps';
import { createRenderHost } from '../../server/render_host/client';
import { comparePanels } from './compare';

type Node = Composition['body'][number];

/** A dashboard as charts-convert exports it: the lowered nodes, and each panel's place and outcome. */
interface ExportedDashboard {
  dashboard?: { title?: string };
  composition: { body: Array<Node & { id?: string }> };
  panels: ExportedPanel[];
}

interface ExportedPanel {
  panelId: string;
  title?: string;
  chartKind?: string;
  grid?: { x: number; y: number; w: number; h: number };
  outcome?: { status?: string; nodeType?: string; reasons?: string[]; omitted?: string[] };
  reference?: { png?: string };
}

const FONTS = fromRoot('src/core/packages/apps/server-internal/assets/fonts');
const FACES = [
  ['Inter', 'inter/Inter-Regular.woff2', '400'],
  ['Inter', 'inter/Inter-Medium.woff2', '500'],
  ['Inter', 'inter/Inter-SemiBold.woff2', '600'],
  ['Inter', 'inter/Inter-Bold.woff2', '700'],
  ['Elastic UI Numeric', 'elastic_ui_numeric/ElasticUINumeric-Variable.woff2', '100 900'],
] as const;
const DEFAULT_GEOMETRY = fromRoot(
  'x-pack/platform/plugins/shared/maps/test/scout/ui/fixtures/files/world_countries_v7.geo.json'
);

/**
 * The charts pack's page width. A `grid` on `snapshot` sizes its panels' charts for that page whatever width it is
 * drawn at, because `snapshot` hands a frame's width to no node.
 */
const PAGE_WIDTH = 960;

const escape = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char] ?? char)
  );

const flag = (args: string[], name: string) => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args.splice(index, 2)[1];
};

const unsupported = ({ panelId, title, outcome }: ExportedPanel): UnsupportedNode => ({
  type: 'unsupported',
  title: title ?? panelId,
  reason:
    outcome?.status === 'refused'
      ? `Not drawn: ${(outcome.reasons ?? []).join('; ')}.`
      : 'Not drawn by Isomer yet.',
});

export const run = async () => {
  const args = process.argv.slice(2);
  const exportsDir = flag(args, '--exports');
  const out = flag(args, '--out');
  const geometryFile = flag(args, '--geometry') ?? DEFAULT_GEOMETRY;
  const compare = args.includes('--compare');
  const names = args.filter((arg) => !arg.startsWith('--'));
  if (!exportsDir || !out) {
    throw new Error(
      'usage: render_dashboards --exports <dir> --out <dir> [--geometry <file>] [--compare] [dashboard ...]'
    );
  }
  mkdirSync(out, { recursive: true });
  const geometry: MapGeometry = { world_countries: JSON.parse(readFileSync(geometryFile, 'utf8')) };
  const fontFaces = FACES.map(
    ([family, file, weight]) =>
      `@font-face{font-family:'${family}';src:url('data:font/woff2;base64,${readFileSync(
        join(FONTS, file)
      ).toString('base64')}') format('woff2');font-weight:${weight}}`
  ).join('\n');
  const drawing = createRenderHost({ geometry });

  const report: Record<string, unknown> = {};
  for (const name of names.length > 0 ? names : ['ecommerce', 'flights', 'logs', 'charts-extra']) {
    const exported: ExportedDashboard = JSON.parse(
      readFileSync(join(exportsDir, `${name}.json`), 'utf8')
    );
    const lowered = new Map(exported.composition.body.map((node) => [node.id, node]));
    const placed = exported.panels.flatMap((panel) =>
      panel.grid ? [{ ...panel, ...panel.grid }] : []
    );
    const title = exported.dashboard?.title ?? name;
    const grid: GridNode = {
      type: 'grid',
      title,
      panels: placed.map(
        (panel): GridPanel => ({
          id: panel.panelId,
          ...(panel.title ? { title: panel.title } : {}),
          x: panel.x,
          y: panel.y,
          w: panel.w,
          h: panel.h,
          node: lowered.get(panel.panelId) ?? unsupported(panel),
        })
      ),
    };
    const composition: Composition = { type: 'view', body: [grid] };

    const htmlStarted = performance.now();
    const htmlFile = join(out, `${name}.html`);
    writeFileSync(
      htmlFile,
      `<!doctype html><html><head><meta charset="utf-8"><title>${escape(
        title
      )}, drawn on Kibana's server</title>
<style>${fontFaces}\nbody{margin:0 auto;width:${PAGE_WIDTH}px}</style></head><body>${await drawing.drawHtml(
        composition
      )}</body></html>`
    );
    const htmlMs = Math.round(performance.now() - htmlStarted);
    const pngStarted = performance.now();
    const pngFile = join(out, `${name}.png`);
    writeFileSync(pngFile, await drawing.drawPng(composition, { width: PAGE_WIDTH, scale: 2 }));
    const pngMs = Math.round(performance.now() - pngStarted);

    // The grid draws its panels in reading order, which is how the comparison finds each one in the page.
    const order = gridReadingOrder(grid).map(({ panel: { id } }) => id);
    const fidelity = compare
      ? await comparePanels(
          htmlFile,
          exportsDir,
          placed
            .filter(({ panelId }) => lowered.has(panelId))
            .map(({ panelId, outcome, reference }) => ({
              panelId,
              index: order.indexOf(panelId),
              ...(outcome?.nodeType ? { nodeType: outcome.nodeType } : {}),
              ...(reference?.png ? { reference: reference.png } : {}),
            })),
          join(out, `${name}.compare`)
        )
      : undefined;
    report[name] = {
      html: htmlFile,
      png: pngFile,
      htmlMs,
      pngMs,
      panels: placed.map(({ panelId, title: panelTitle, chartKind, outcome }) => ({
        panelId,
        title: panelTitle,
        chartKind,
        status: outcome?.status,
        ...(outcome?.omitted?.length ? { omitted: outcome.omitted } : {}),
        ...(fidelity?.[panelId] === undefined ? {} : { mismatchedPercent: fidelity[panelId] }),
      })),
    };
    // eslint-disable-next-line no-console
    console.log(name, JSON.stringify({ html: htmlFile, png: pngFile, htmlMs, pngMs }));
  }
  await drawing.close();
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
};
