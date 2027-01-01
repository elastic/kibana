/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import { MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
import type { Owner } from '../../../common/constants/types';
import type { Observable } from '../../../common/types/domain';
import type { ObservablesAddedEventPayload } from '../../events/types';
import type { CasesClientArgs } from '..';
import type { CaseSavedObjectTransformed } from '../../common/types/case';

/** The trigger's event schema caps both arrays at this many entries. */
const MAX_OBSERVABLES_PER_EVENT = MAX_OBSERVABLES_PER_CASE;

/**
 * Emits `cases.observablesAdded` for the given newly-added observables, one event per 50 in
 * insertion order, so every new observable reaches workflows within the event schema's limit.
 */
export const emitObservablesAddedEvent = (
  clientArgs: CasesClientArgs,
  theCase: CaseSavedObjectTransformed,
  added: Observable[]
): void => {
  for (const observables of chunk(added, MAX_OBSERVABLES_PER_EVENT)) {
    const payload: ObservablesAddedEventPayload = {
      caseId: theCase.id,
      owner: theCase.attributes.owner as Owner,
      // Both arrays are index-aligned: observableTypeKeys[i] is the type of observableIds[i].
      observableIds: observables.map(({ id }) => id),
      observableTypeKeys: observables.map(({ typeKey }) => typeKey),
    };
    clientArgs.casesEventBus?.emitObservablesAdded(clientArgs.request, payload);
  }
};
