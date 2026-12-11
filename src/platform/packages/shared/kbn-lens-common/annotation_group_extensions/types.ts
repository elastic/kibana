/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ComponentType } from 'react';
import type {
  EventAnnotationConfig,
  EventAnnotationGroupConfig,
} from '@kbn/event-annotation-common';
import type { AnnotationGroupParams } from '../visualizations/xy/types';

export interface LensAnnotationGroupControlsProps {
  /** The library group the layer shows. */
  readonly groupId: string;
  readonly group: EventAnnotationGroupConfig;
  /** The layer's current choices; undefined until any is made. */
  readonly params: AnnotationGroupParams | undefined;
  readonly onChange: (params: AnnotationGroupParams | undefined) => void;
}

/**
 * Lets the owner of a library annotation group add controls to the Lens layers that show it, so
 * each chart narrows the group without editing it (for example, to some rules of an alerts
 * group). The layer saves the choices; its annotations are resolved from the group and them
 * whenever the chart loads and whenever a choice changes.
 *
 * @experimental
 */
export interface LensAnnotationGroupExtension {
  /** Namespaced id, e.g. `alertingV2.alertEpisodes`. */
  readonly id: string;
  /** Whether this extension owns the library group with this saved object id. */
  readonly isApplicable: (groupId: string) => boolean;
  /** Controls shown in the layer panel of a layer of the group. */
  readonly Controls: ComponentType<LensAnnotationGroupControlsProps>;
  /**
   * The annotations the layer draws, from the group's and the layer's choices. A rejection draws
   * the group as saved.
   */
  readonly resolveAnnotations: (args: {
    readonly groupId: string;
    readonly group: EventAnnotationGroupConfig;
    readonly params: AnnotationGroupParams;
  }) => Promise<EventAnnotationConfig[]>;
}
