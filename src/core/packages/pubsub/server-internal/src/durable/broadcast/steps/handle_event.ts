/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { skippedEvent, type DeliveryEvent } from '../../../delivery/events';
import type { DeliveryPolicy } from '../../../delivery/policy';
import { retryAs } from '../../../delivery/retry';
import { assertNever, type StepDefinition } from '../../../delivery/step';
import type { BaseState } from '../../../delivery/transitions';
import type { DeliverDocumentResult } from '../../deliver_document';
import type { ReadDocument } from '../../event_reader';
import { EVENT_SCHEMA_VERSION } from '../../events_index';
import type { ConsumerIO } from '../../io';
import { transitionTo, type Transition } from '../state';
import type { SuccessorsOf } from '../successors';

export const Name = 'HANDLE_EVENT' as const;

/** Runs the handler on the first event of a page, one event at a time. */
export interface State extends BaseState {
  readonly controlState: typeof Name;
  readonly upTo: number;
  /** Never empty. */
  readonly events: readonly ReadDocument[];
  /** Where the next read starts once every event of the page was handled. */
  readonly nextAfter: number;
}

export const step = (
  state: State,
  io: ConsumerIO,
  { maxHandlerRetries }: DeliveryPolicy
): StepDefinition<Transition<SuccessorsOf<typeof Name>>, DeliverDocumentResult> => ({
  action: () => io.deliver(state.events[0]),
  transition: (result) => {
    const subject = describe(state.events[0]);
    switch (result.type) {
      case 'handled':
        return nextEvent(state);
      case 'invalid_event':
        // Reading it again will not help.
        return nextEvent(
          state,
          skippedEvent('invalid_event', `Skipping ${subject}: ${result.message}.`)
        );
      case 'newer_version':
        // Skipping it would lose it on every node that is not upgraded yet.
        return retryAs(
          state,
          transitionTo(state, Name, pageOf(state)),
          `Waiting for this node to be upgraded: ${subject} has schema version ${result.schemaVersion}, above ${EVENT_SCHEMA_VERSION}.`
        );
      case 'handler_failed': {
        const message = `Handler failed on ${subject}: ${result.message}.`;
        if (state.retryCount < maxHandlerRetries) {
          return retryAs(state, transitionTo(state, Name, pageOf(state)), message);
        }
        return nextEvent(state, skippedEvent('handler_failed', `${message} Skipping it.`));
      }
      default:
        return assertNever(result);
    }
  },
});

const describe = (document: ReadDocument): string =>
  document.type === 'event'
    ? `event "${document.id}" at ${document.seqNo}`
    : `document "${document.documentId}" at ${document.seqNo}`;

const pageOf = ({ upTo, events, nextAfter }: State) => ({ upTo, events, nextAfter });

const nextEvent = (state: State, event?: DeliveryEvent): Transition<SuccessorsOf<typeof Name>> => {
  const { upTo, nextAfter } = state;
  const [, ...events] = state.events;
  if (events.length > 0) {
    return transitionTo(state, Name, { upTo, events, nextAfter }, { event });
  }
  if (nextAfter < upTo) {
    return transitionTo(state, 'READ_EVENTS', { position: nextAfter, upTo }, { event });
  }
  return transitionTo(state, 'WAIT_FOR_CHANGE', { position: upTo }, { event });
};
