/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BehaviorSubject } from 'rxjs';

import type {
  ControlsGroupState,
  ControlWidth,
  PinnedControlLayoutState,
} from '@kbn/controls-schemas';
import type { DefaultEmbeddableApi } from '@kbn/embeddable-plugin/public';
import type {
  CanIndicateRelatedChildren,
  HasSerializedChildState,
  PresentationContainer,
  PublishesDisabledActionIds,
  PublishesUnifiedSearch,
  PublishesViewMode,
  PublishingSubject,
} from '@kbn/presentation-publishing';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';

export type { ControlWidth };

type ControlState = ControlsGroupState[number];
export type ControlPanelState = Pick<ControlState, 'width' | 'grow'> & { order: number };

export interface ControlRendererServices {
  uiActions: UiActionsStart;
}

export interface ControlsLayout {
  controls: {
    [id: string]: PinnedControlLayoutState;
  };
}

export type ControlsRendererParentApi = Pick<
  PresentationContainer,
  'children$' | 'addNewPanel' | 'replacePanel' | 'removePanel'
> &
  Partial<CanIndicateRelatedChildren> &
  Partial<PublishesUnifiedSearch> &
  PublishesViewMode &
  HasSerializedChildState<object> &
  Partial<PublishesDisabledActionIds> & {
    registerChildApi: (api: DefaultEmbeddableApi) => void;
    isCompressed?: () => boolean;
  };

export interface PublishesFocusedPanelId {
  focusedPanelId$: BehaviorSubject<string | undefined>;
}

export interface PublishesRequired {
  required$: PublishingSubject<boolean | undefined>;
  setRequired: (required: boolean | undefined) => void;
}

export interface PublishesLabel {
  label$: PublishingSubject<string | undefined>;
}
