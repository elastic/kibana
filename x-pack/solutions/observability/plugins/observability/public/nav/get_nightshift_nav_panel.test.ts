/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { getNightshiftNavPanel } from './get_nightshift_nav_panel';

const getPanel = (nightshiftCapabilities: Record<string, boolean>) => {
  const core = coreMock.createStart();
  core.application.capabilities = {
    ...core.application.capabilities,
    nightshift: nightshiftCapabilities,
  };
  return getNightshiftNavPanel(core)[0];
};

const prepend = (path: string) => path;

describe('getNightshiftNavPanel', () => {
  it('hides Settings without the manage and configure capability', () => {
    const links = (getPanel({ show: true }).children ?? []).flatMap(
      (group) => group.children?.map(({ link }) => link) ?? []
    );

    expect(links).toEqual([
      'nightshift:overview',
      'nightshift:automations',
      'nightshift:detections',
      'nightshift:knowledge',
    ]);
  });

  it('highlights Overview only on the app root and Detections on its sub-routes', () => {
    const [overviewGroup, mainGroup] = getPanel({ show: true }).children ?? [];
    const overview = overviewGroup.children?.[0];
    const detections = mainGroup.children?.find(({ link }) => link === 'nightshift:detections');
    const isActive = (node: typeof overview, pathNameSerialized: string) =>
      node?.getIsActive?.({ pathNameSerialized, prepend } as never);

    expect(isActive(overview, '/app/nightshift')).toBe(true);
    expect(isActive(overview, '/app/nightshift/automations')).toBe(false);
    expect(isActive(detections, '/app/nightshift/detections/rules')).toBe(true);
  });
});
