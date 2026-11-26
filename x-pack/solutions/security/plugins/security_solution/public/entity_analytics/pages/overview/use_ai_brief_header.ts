/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { AppHeaderMenu } from '@kbn/app-header';
import { useKibana } from '../../../common/lib/kibana';
import { useEntityAnalyticsSettingsMenuItem } from '../entity_analytics_home_header';

interface AiBriefItem {
  id: string;
  label: string;
  testId: string;
}

/** The header's AI brief as v.1 offers it, on the Overview and the Risk graph alike. */
const PRIMARY_ACTION: AiBriefItem = {
  id: 'eaOverviewAiBrief',
  label: 'Generate AI brief',
  testId: 'eaOverviewAiBrief',
};

/**
 * What a page with an AI brief hands to its app header, and the element the brief's popover
 * anchors to once asked for.
 *
 * - As a plain menu item (`item`), the only thing in the menu.
 * - As the header's primary action: "Generate AI brief" in the app menu's primary action slot,
 *   with the menu of the All entities header behind the three dots (Settings, docs), less its
 *   product tour.
 */
export const useAiBriefHeader = ({
  isPrimaryAction,
  item,
}: {
  isPrimaryAction: boolean;
  item: AiBriefItem;
}) => {
  const { docLinks } = useKibana().services;
  const settingsItem = useEntityAnalyticsSettingsMenuItem();
  const [briefAnchor, setBriefAnchor] = useState<HTMLElement | null>(null);
  const closeBrief = useCallback(() => setBriefAnchor(null), []);

  const menu = useMemo<AppHeaderMenu>(() => {
    const run = (params?: { triggerElement: HTMLElement }) =>
      setBriefAnchor((current) => (current ? null : params?.triggerElement ?? null));
    return isPrimaryAction
      ? {
          primaryActionItem: { ...PRIMARY_ACTION, iconType: 'sparkles', run },
          items: [settingsItem],
        }
      : { items: [{ ...item, iconType: 'sparkles', order: 1, run }] };
    // `item` is a constant of the calling page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPrimaryAction, settingsItem]);

  return {
    menu,
    docLink: isPrimaryAction
      ? docLinks.links.securitySolution.entityAnalytics.entityRiskScoring
      : undefined,
    briefAnchor,
    closeBrief,
  };
};
