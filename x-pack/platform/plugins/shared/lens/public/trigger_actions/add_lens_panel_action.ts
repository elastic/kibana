/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type { EmbeddableApiContext } from '@kbn/presentation-publishing';
import { apiHasAppContext, apiIsPresentationContainer } from '@kbn/presentation-publishing';
import type { LensApi } from '@kbn/lens-common-2';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';
import { ADD_PANEL_VISUALIZATION_GROUP } from '@kbn/embeddable-plugin/public';
import { i18n } from '@kbn/i18n';
import type { LensPluginStartDependencies } from '../plugin';
import { lensVisTypeAlias } from '../vis_type_alias';
import { getParentContext } from '../react_embeddable/helper';
import { mountInlinePanel } from '../react_embeddable/mount';
import { generateId } from '../id_generator';

export function getAddLensPanelAction(deps: LensPluginStartDependencies, core: CoreStart) {
  const navigateToLensApp = ({ embeddable }: EmbeddableApiContext) => {
    deps.embeddable.getStateTransfer().navigateToEditor(lensVisTypeAlias.alias!.app, {
      path: lensVisTypeAlias.alias!.path,
      state: {
        originatingApp: apiHasAppContext(embeddable) ? embeddable.getAppContext().currentAppId : '',
        originatingPath: apiHasAppContext(embeddable)
          ? embeddable.getAppContext().getCurrentPath?.()
          : undefined,
        originatingContainer: getParentContext(embeddable)?.type,
        searchSessionId: deps.data.search.session.getSessionId(),
      },
    });
  };

  return {
    id: 'addLensPanelAction',
    getIconType: () => 'chartBarVertical',
    order: lensVisTypeAlias.order,
    isCompatible: async () => true,
    execute: async (context: EmbeddableApiContext) => {
      const { embeddable: api, returnFocus } = context;
      // Containers that can host panels (e.g. dashboards) get the inline flyout,
      // anything else (e.g. Canvas) keeps navigating to the Lens app
      if (!apiIsPresentationContainer(api) || !apiHasAppContext(api)) {
        navigateToLensApp(context);
        return;
      }
      const uuid = generateId();
      mountInlinePanel({
        core,
        api,
        loadContent: async ({ closeFlyout } = { closeFlyout: () => {} }) => {
          const embeddable = await api.addNewPanel<object, LensApi>({
            maybePanelId: uuid,
            panelType: LENS_EMBEDDABLE_TYPE,
            serializedState: {
              id: uuid,
              isNewPanel: true,
              newPanelType: 'dsl',
              attributes: { references: [] },
            },
          });
          return embeddable?.getEditPanel?.({ closeFlyout });
        },
        options: { uuid, returnFocus },
      });
    },
    grouping: [ADD_PANEL_VISUALIZATION_GROUP],
    getDisplayName: () =>
      i18n.translate('xpack.lens.app.createVisualizationTitle', {
        defaultMessage: 'Create visualization',
      }),
    getDisplayNameTooltip: () =>
      i18n.translate('xpack.lens.app.createVisualizationTooltip', {
        defaultMessage: 'Build with the point-and-click editor',
      }),
  };
}
