/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Plugin, CoreSetup } from '@kbn/core/public';
import type { ExpressionsSetup } from '@kbn/expressions-plugin/public';
import { palette, systemPalette } from '../common';

import { ThemeService } from './services';
import { PaletteService } from './services/palettes/service';
import { ActiveCursor } from './services/active_cursor';
import { AnnotationTooltipRegistry } from './services/annotation_tooltips';

interface SetupDependencies {
  expressions: ExpressionsSetup;
}

/** @public */
export interface ChartsPluginSetup {
  theme: Omit<ThemeService, 'init'>;
  palettes: ReturnType<PaletteService['setup']>;
  /** Lets plugins draw the hover of their annotations on XY charts. @experimental */
  annotationTooltips: Pick<AnnotationTooltipRegistry, 'register'>;
}

/** @public */
export type ChartsPluginStart = Omit<ChartsPluginSetup, 'annotationTooltips'> & {
  activeCursor: ActiveCursor;
  /** Renders an annotation hover with the registered renderers. @experimental */
  annotationTooltips: Pick<AnnotationTooltipRegistry, 'render'>;
};

/** @public */
export class ChartsPlugin implements Plugin<ChartsPluginSetup, ChartsPluginStart> {
  private readonly themeService = new ThemeService();
  private readonly paletteService = new PaletteService();
  private readonly activeCursor = new ActiveCursor();
  private readonly annotationTooltips = new AnnotationTooltipRegistry();

  private palettes: undefined | ReturnType<PaletteService['setup']>;

  public setup(core: CoreSetup, dependencies: SetupDependencies): ChartsPluginSetup {
    dependencies.expressions.registerFunction(palette);
    dependencies.expressions.registerFunction(systemPalette);
    this.themeService.init(core.theme);
    this.palettes = this.paletteService.setup(core.theme.theme$);
    this.activeCursor.setup();

    return {
      theme: this.themeService,
      palettes: this.palettes,
      annotationTooltips: { register: this.annotationTooltips.register },
    };
  }

  public start(): ChartsPluginStart {
    return {
      theme: this.themeService,
      palettes: this.palettes!,
      activeCursor: this.activeCursor,
      annotationTooltips: { render: this.annotationTooltips.render },
    };
  }
}
