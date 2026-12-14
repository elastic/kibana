/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lensApiConfigSchemaESQL } from '@kbn/lens-embeddable-utils';
import { LOCAL_INDICES } from '../../../../common/indices';
import { GRID_COLUMNS } from '../../../utils/lens_dashboard';
import { buildVersionsPanels, versionsSectionConfigs } from './versions_panels';
import {
  jsErrorsByVersionQuery,
  sessionsByVersionQuery,
  vitalByVersionQuery,
  type VersionsQueryParams,
} from './versions_esql';

const params: VersionsQueryParams = {
  serviceName: 'storefront-web',
  environment: 'production',
  indices: LOCAL_INDICES,
};

const panels = () => versionsSectionConfigs(params).flatMap((section) => section.panels);

const queryOf = (id: string): string | undefined => {
  const config = panels().find((panel) => panel.id === id)?.config;
  const layer = config?.type === 'xy' ? config.layers.find((l) => 'data_source' in l) : config;
  const source = layer && 'data_source' in layer ? layer.data_source : undefined;
  return source && 'query' in source ? source.query : undefined;
};

describe('versions panels', () => {
  it('has the sections of the versions dashboard, open, each starting with its text', () => {
    const sections = versionsSectionConfigs(params);

    expect(sections.map(({ id }) => id)).toEqual(['versions-overview', 'versions-web-vitals']);
    sections.forEach(({ collapsed, text }) => {
      expect(collapsed).toBe(false);
      expect(text).toBeTruthy();
    });
  });

  it('has a panel for the versions, their sessions, adoption and errors, and each core web vital', () => {
    expect(panels().map(({ id }) => id)).toEqual([
      'versions-sessions',
      'versions-adoption',
      'versions-js-errors',
      'versions-lcp',
      'versions-inp',
      'versions-cls',
    ]);
  });

  it('reads each panel from its query', () => {
    expect(queryOf('versions-sessions')).toBe(sessionsByVersionQuery(params));
    expect(queryOf('versions-adoption')).toBe(sessionsByVersionQuery(params));
    expect(queryOf('versions-js-errors')).toBe(jsErrorsByVersionQuery(params));
    expect(queryOf('versions-lcp')).toBe(vitalByVersionQuery(params, 'lcp'));
    expect(queryOf('versions-inp')).toBe(vitalByVersionQuery(params, 'inp'));
    expect(queryOf('versions-cls')).toBe(vitalByVersionQuery(params, 'cls'));
  });

  it('splits each chart into a series per version', () => {
    panels()
      .filter(({ config }) => config.type === 'xy')
      .forEach(({ config }) => {
        if (config.type !== 'xy') {
          throw new Error('not an xy config');
        }
        expect(config.layers[0]).toMatchObject({
          x: { column: 'time' },
          breakdown_by: { column: 'version' },
        });
      });
  });

  it('describes what each panel measures', () => {
    panels().forEach(({ description }) => expect(description).toBeTruthy());
  });

  it('is valid as-code ES|QL configs', () => {
    panels().forEach(({ config }) => {
      expect(() => lensApiConfigSchemaESQL.parse(config)).not.toThrow();
    });
  });

  it('lays each section out within the dashboard grid', () => {
    versionsSectionConfigs(params).forEach(({ panels: sectionPanels }) => {
      sectionPanels.forEach(({ grid }) => {
        expect(grid.x).toBeGreaterThanOrEqual(0);
        expect(grid.x + grid.w).toBeLessThanOrEqual(GRID_COLUMNS);
      });
    });
  });

  it('builds a Lens panel from each config, and a text panel for each section', () => {
    const sections = buildVersionsPanels(params);

    expect(sections.map(({ id }) => id)).toEqual(['versions-overview', 'versions-web-vitals']);
    const types = sections.map(({ panels: sectionPanels }) =>
      sectionPanels.map((panel) => ('type' in panel ? panel.type : undefined))
    );
    expect(types[0]).toEqual(['markdown', 'lens', 'lens', 'lens']);
    expect(types[1]).toEqual(['markdown', 'lens', 'lens', 'lens']);
  });

  it('shows the adoption as each version’s share of the sessions', () => {
    const config = panels().find(({ id }) => id === 'versions-adoption')?.config;

    expect(config?.type === 'xy' && config.layers[0]).toMatchObject({
      type: 'area_percentage',
      y: [{ column: 'sessions' }],
    });
  });

  it('keeps the newest time bucket on charts over time', () => {
    const [overview] = buildVersionsPanels(params);
    const sessions = overview.panels.find(
      (panel) => 'id' in panel && panel.id === 'versions-sessions'
    );
    const layers = JSON.stringify(
      sessions && 'config' in sessions
        ? (sessions.config as { attributes: unknown }).attributes
        : undefined
    );

    expect(layers).toContain('"dropPartials":false');
  });
});
