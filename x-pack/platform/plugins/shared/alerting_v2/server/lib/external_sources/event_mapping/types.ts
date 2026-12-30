/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CreateAlertEventData,
  CreateSignalEventData,
  ExternalSourceType,
} from '@kbn/alerting-v2-schemas';

/**
 * Why a connector event is not turned into an alert or signal. `invalid_payload` is an event
 * whose data does not have the shape the source type documents. `missing_identity` is an event
 * with nothing to build a stable series identity from.
 */
export type ExternalSourceEventSkipReason = 'invalid_payload' | 'missing_identity';

export type ExternalSourceEventMapResult<TEvent> =
  | { readonly ok: true; readonly event: TEvent }
  | {
      readonly ok: false;
      readonly reason: ExternalSourceEventSkipReason;
      readonly message: string;
    };

export interface ExternalSourceEventMapOptions {
  /**
   * Id of the external source that received the event. It prefixes the fingerprint, so each
   * external source is its own series even when two of them report the same alert.
   */
  readonly externalSourceId: string;
}

export interface ExternalSourceAlertMapOptions extends ExternalSourceEventMapOptions {
  /** Routing tags of the external source, written as `routing.tags` on the alert event. */
  readonly routingTags?: readonly string[];
}

/**
 * Maps the data of a connector event of one external source type to the input of the alert
 * event client. `eventData` is the bus event data as it arrives, so the mapper narrows it.
 * The mapper does not decide which of the two to call: that follows the `kind` of the
 * external source.
 */
export interface ExternalSourceEventMapper {
  readonly type: ExternalSourceType;
  toAlert(
    eventData: unknown,
    options: ExternalSourceAlertMapOptions
  ): ExternalSourceEventMapResult<CreateAlertEventData>;
  toSignal(
    eventData: unknown,
    options: ExternalSourceEventMapOptions
  ): ExternalSourceEventMapResult<CreateSignalEventData>;
}
