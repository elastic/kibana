/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardSection, DashboardStateInput } from '@kbn/as-code-dashboard-schema';
import type { ParsedPanel } from '../../../../../../../../common/siem_migrations/parsers/types';
import { generateAssistantComment } from '../../../../../common/task/util/comments';
import { MigrationTranslationResult } from '../../../../../../../../common/siem_migrations/constants';
import type { GraphNode, TranslatedPanels } from '../../types';
import type { MigrationDashboardPanel } from '../../sub_graphs/translate_panel/nodes/translation_result/panel_builders';

type DashboardSectionState = Omit<DashboardSection, 'panels'> & {
  panels: MigrationDashboardPanel[];
};

type DashboardWidget = MigrationDashboardPanel | DashboardSectionState;

type DashboardStatePayload = Pick<DashboardStateInput, 'title' | 'description' | 'panels'>;

const buildDashboardPanels = (
  translatedPanels: TranslatedPanels,
  originalPanels: ParsedPanel[]
): DashboardWidget[] => {
  const sections = new Map<string, DashboardSectionState>();
  const widgets: DashboardWidget[] = [];

  for (const translated of translatedPanels) {
    const sectionInfo = originalPanels[translated.index]?.section;
    if (!sectionInfo) {
      widgets.push(translated.data);
    } else {
      const existing = sections.get(sectionInfo.id);
      if (existing) {
        existing.panels.push(translated.data);
        existing.grid.y = Math.min(existing.grid.y, translated.data.grid.y);
      } else {
        const section: DashboardSectionState = {
          id: sectionInfo.id,
          title: sectionInfo.title,
          collapsed: true,
          grid: { y: translated.data.grid.y },
          panels: [translated.data],
        };
        sections.set(sectionInfo.id, section);
        widgets.push(section);
      }
    }
  }

  return widgets;
};

export const getAggregateDashboardNode = (): GraphNode => {
  return async (state) => {
    const title = state.original_dashboard.title || 'Untitled Dashboard';
    const description = state.description || '';

    if (!state.translated_panels?.length) {
      return {
        elastic_dashboard: {
          title,
          description,
        },
        translation_result: MigrationTranslationResult.UNTRANSLATABLE,
        comments: [generateAssistantComment('No panels found')],
      };
    }

    // Recover original order (the translated_panels is built asynchronously so the panels are in the order they complete the translation, not the original order)
    const panels = state.translated_panels.sort((a, b) => a.index - b.index);

    const allErrors = panels.every((panel) => panel.error);
    if (allErrors) {
      // The dashboard migration status will be set to 'failed' and the error stored in the document.
      throw new Error(
        `All panels failed to translate. Aborting dashboard generation. First error: ${panels[0].error}` // Only show the first error to avoid overly long error messages
      );
    }

    const dashboardState: DashboardStatePayload = {
      title,
      description,
      panels: buildDashboardPanels(panels, state.parsed_original_dashboard.panels),
    };

    let translationResult: MigrationTranslationResult;

    const allTranslated = panels.every(
      (panel) => panel.translation_result === MigrationTranslationResult.FULL
    );
    if (allTranslated) {
      translationResult = MigrationTranslationResult.FULL;
    } else {
      const allUntranslatable = panels.every(
        (panel) => panel.translation_result === MigrationTranslationResult.UNTRANSLATABLE
      );
      if (allUntranslatable) {
        translationResult = MigrationTranslationResult.UNTRANSLATABLE;
      } else {
        translationResult = MigrationTranslationResult.PARTIAL;
      }
    }

    // Aggregate all comments from the individual panel translations, with a header for each panel
    const comments = panels.flatMap((panel) => {
      if (panel.comments?.length) {
        return [generateAssistantComment(`# Panel "${panel.title}"`), ...panel.comments];
      }
      return [];
    });

    return {
      elastic_dashboard: {
        title,
        description,
        data: JSON.stringify(dashboardState),
      },
      translation_result: translationResult,
      comments,
    };
  };
};
