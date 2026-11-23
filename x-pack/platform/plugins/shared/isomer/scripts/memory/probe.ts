/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A dev tool: draws one composition over and over through the render host, and tabulates what each draw costs:
// wall time, the render process's resident memory and its high-water mark, and this process's resident memory,
// which stands in for Kibana's (it loads the render host's client, never an engine).
//
//   node x-pack/platform/plugins/shared/isomer/scripts/probe_memory.js --composition flights.isomer.json \
//     [--format png|pdf|html] [--runs 3] [--width 960] [--scale 2] [--heap-mb 256] [--semi-space-mb 2] [--fresh] [--warm] \
//     [--stages [file.log]]
//
// `--fresh` forks a new render process for each run, so every run is a first draw. `--warm` has each new process
// draw a line of text first, as a process forked ahead of its first draw has its engines loaded. `--stages` turns
// on `ISOMER_MEMORY_PROBE` in the render process, which forces a GC at each stage and so changes what it measures.

import { existsSync, readFileSync } from 'node:fs';
import type { Composition } from '@elastic/isomer-sdk';
import type { MarkdownNode } from '@kbn/isomer-components';
import type { MapGeometry } from '@kbn/isomer-primitives-maps';
import { fromRoot } from '@kbn/repo-info';
import { createRenderHost } from '../../server/render_host/client';

const WORLD_COUNTRIES = fromRoot(
  'x-pack/platform/plugins/shared/maps/test/scout/ui/fixtures/files/world_countries_v7.geo.json'
);

type Format = 'png' | 'pdf' | 'html';

const flags = (argv: string[]) => {
  const values: Record<string, string | true> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      values[arg.slice(2)] = true;
    } else {
      values[arg.slice(2)] = next;
      index += 1;
    }
  }
  return values;
};

const mb = (bytes: number | undefined) =>
  bytes === undefined ? '' : (bytes / 1_048_576).toFixed(1);

export const run = async () => {
  const args = flags(process.argv.slice(2));
  const { composition: file, stages } = args;
  if (typeof file !== 'string') {
    throw new Error('--composition <file.isomer.json> is required');
  }
  const format = (args.format as Format | undefined) ?? 'png';
  const runs = Number(args.runs ?? 3);
  const width = Number(args.width ?? 960);
  const scale = args.scale === undefined ? undefined : Number(args.scale);
  const fresh = Boolean(args.fresh);
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  const composition: Composition = parsed.composition ?? parsed;
  const geometry: MapGeometry = existsSync(WORLD_COUNTRIES)
    ? { world_countries: JSON.parse(readFileSync(WORLD_COUNTRIES, 'utf8')) }
    : {};
  const createHost = () =>
    createRenderHost({
      geometry,
      ...(args['heap-mb'] === undefined ? {} : { heapMb: Number(args['heap-mb']) }),
      ...(args['semi-space-mb'] === undefined
        ? {}
        : { semiSpaceMb: Number(args['semi-space-mb']) }),
      ...(stages ? { env: { ISOMER_MEMORY_PROBE: stages === true ? '1' : stages } } : {}),
    });
  const draw = async (host: ReturnType<typeof createHost>) => {
    switch (format) {
      case 'html':
        return (await host.drawHtml(composition)).length;
      case 'png':
        return (await host.drawPng(composition, { width, ...(scale ? { scale } : {}) })).length;
      case 'pdf':
        return (await host.drawPdf(composition, { width })).length;
    }
  };

  const warmUp: MarkdownNode = { type: 'markdown', text: 'Warm.' };
  const warm = async (host: ReturnType<typeof createHost>) => {
    if (args.warm) {
      await host.drawPng({ type: 'view', body: [warmUp] });
    }
    return host;
  };

  const before = process.memoryUsage.rss();
  const rows: Array<Record<string, string | number>> = [];
  let host = await warm(createHost());
  try {
    for (let index = 0; index < runs; index += 1) {
      if (fresh && index > 0) {
        await host.close();
        host = await warm(createHost());
      }
      const started = performance.now();
      const outputBytes = await draw(host);
      rows.push({
        run: index + 1,
        pid: host.pid ?? '',
        wallMs: Math.round(performance.now() - started),
        outputKB: Math.round(outputBytes / 1024),
        childPeakRssMB: mb(host.memory?.peakRss),
        childRssMB: mb(host.memory?.rss),
        thisRssMB: mb(process.memoryUsage.rss()),
        thisRssChangeMB: mb(process.memoryUsage.rss() - before),
      });
    }
  } finally {
    await host.close();
  }
  const engines = Object.keys(require.cache).filter((id) =>
    /@elastic\/charts\/|isomer-image-takumi|@takumi-rs|isomer-charts-elastic/.test(id)
  );
  process.stdout.write(
    `${file}: ${format} x${runs} at ${width}px${scale ? `, scale ${scale}` : ''}${
      fresh ? ', a new render process each run' : ', one render process'
    }${args.warm ? ', warmed' : ''}; this process before: ${mb(
      before
    )} MB, engine modules it loaded: ${engines.length} (${process.platform} ${process.arch}, Node ${
      process.version
    })\n`
  );
  const columns = Object.keys(rows[0] ?? {});
  for (const cells of [
    columns,
    ...rows.map((row) => columns.map((column) => String(row[column]))),
  ]) {
    process.stdout.write(`${cells.map((cell) => cell.padStart(16)).join('')}\n`);
  }
};
