/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup } from '@kbn/core/public';
import type { EmbeddableSetup } from '@kbn/embeddable-plugin/public';
import type { VisualizationsSetup } from '@kbn/visualizations-plugin/public';
import type { VegaPluginStartDependencies } from '../plugin';
import { registerVegaAddFromLibrary } from '../embeddable/register_vega_add_from_library';
import { getVegaLibraryVisTypeAlias } from '../vega_library_vis_type_alias';

interface RegisterVegaLibraryParams {
  core: CoreSetup<VegaPluginStartDependencies>;
  visualizations: VisualizationsSetup;
  embeddable: EmbeddableSetup;
  /** Whether legacy Vega visualizations are listed and edited like Vega library items. */
  isLegacyListingEnabled: () => boolean;
}

/** Lists Vega library items in Visualize and offers them to dashboards. Loaded lazily so the plugin entry stays small. */
export const registerVegaLibrary = ({
  core,
  visualizations,
  embeddable,
  isLegacyListingEnabled,
}: RegisterVegaLibraryParams) => {
  // Resolves when the editor closes.
  const openLibraryEditor = async (target: { id: string } | { legacyId: string }) => {
    const [[coreStart, startDeps], { openVegaLibraryEditor }] = await Promise.all([
      core.getStartServices(),
      import('./open_vega_library_editor'),
    ]);
    await openVegaLibraryEditor({ core: coreStart, deps: startDeps, ...target });
  };

  visualizations.registerAlias(
    getVegaLibraryVisTypeAlias({
      openLibraryEditor: (id) => openLibraryEditor({ id }),
      openLegacyVisualization: (legacyId) => openLibraryEditor({ legacyId }),
      isLegacyListingEnabled,
    })
  );
  registerVegaAddFromLibrary(embeddable);
};
