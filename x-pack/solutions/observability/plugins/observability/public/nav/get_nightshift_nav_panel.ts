/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PanelOpenerChildDefinition, RootNodeDefinition } from '@kbn/core-chrome-browser';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { NightshiftNavigationIcon } from '@kbn/observability-shared-plugin/public';

const NIGHTSHIFT_PATH = '/app/nightshift';

const startsWithPath =
  (path: string): NonNullable<RootNodeDefinition['getIsActive']> =>
  ({ pathNameSerialized, prepend }) =>
    pathNameSerialized.startsWith(prepend(`${NIGHTSHIFT_PATH}${path}`));

const isOverviewActive: NonNullable<RootNodeDefinition['getIsActive']> = ({
  pathNameSerialized,
  prepend,
}) => {
  const root = prepend(NIGHTSHIFT_PATH);
  return pathNameSerialized === root || pathNameSerialized === `${root}/`;
};

const section = (children: PanelOpenerChildDefinition[]): PanelOpenerChildDefinition => ({
  breadcrumbStatus: 'hidden',
  children,
});

export const getNightshiftNavPanel = (core: CoreStart): RootNodeDefinition[] => {
  const { canManageAndConfigure } = getNightshiftCapabilities(
    core.application.capabilities.nightshift
  );

  return [
    {
      id: 'nightshift',
      title: i18n.translate('xpack.observability.nav.nightshift', {
        defaultMessage: 'Elastic nightshift',
      }),
      icon: NightshiftNavigationIcon,
      renderAs: 'panelOpener',
      getIsActive: startsWithPath(''),
      children: [
        section([{ link: 'nightshift:overview', getIsActive: isOverviewActive }]),
        section([
          { link: 'nightshift:automations', getIsActive: startsWithPath('/automations') },
          { link: 'nightshift:detections', getIsActive: startsWithPath('/detections') },
          { link: 'nightshift:knowledge', getIsActive: startsWithPath('/knowledge') },
        ]),
        ...(canManageAndConfigure
          ? [section([{ link: 'nightshift:settings', getIsActive: startsWithPath('/settings') }])]
          : []),
      ],
    },
  ];
};
