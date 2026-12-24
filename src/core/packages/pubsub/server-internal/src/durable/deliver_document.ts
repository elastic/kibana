/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import type { Deliver, DeliverResult } from '../delivery/deliver';
import type { ReadDocument, StoredEvent } from './event_reader';

export type DeliverDocumentResult =
  | DeliverResult
  /** The stored document or its data does not parse: no retry can deliver it. */
  | { readonly type: 'invalid_event'; readonly message: string }
  /** Written by a newer Kibana: this node can deliver it once it is upgraded. */
  | { readonly type: 'newer_version'; readonly schemaVersion: number };

/** Delivers one document read from the events index, if this node can read it. */
export type DeliverDocument = (document: ReadDocument) => Promise<DeliverDocumentResult>;

export const createDeliverDocument =
  (deliver: Deliver): DeliverDocument =>
  async (document) => {
    switch (document.type) {
      case 'unreadable':
        return { type: 'invalid_event', message: document.reason };
      case 'newer_version':
        return { type: 'newer_version', schemaVersion: document.schemaVersion };
    }
    const parsed = parseEvent(document);
    return parsed.type === 'parsed' ? deliver(parsed.event) : parsed;
  };

/** Each call parses its own copy, so a consumer's handler cannot change another one's event. */
const parseEvent = ({
  id,
  topic,
  publisher,
  acceptedAt,
  serializedData,
}: StoredEvent):
  | { readonly type: 'parsed'; readonly event: PubSubEvent<unknown> }
  | Extract<DeliverDocumentResult, { type: 'invalid_event' }> => {
  try {
    const data = JSON.parse(serializedData);
    return { type: 'parsed', event: Object.freeze({ id, topic, publisher, acceptedAt, data }) };
  } catch (error) {
    return { type: 'invalid_event', message: `its data does not parse (${error.message})` };
  }
};
