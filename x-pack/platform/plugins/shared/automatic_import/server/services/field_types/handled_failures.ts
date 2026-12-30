/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFieldValue } from '../../../common';

// The message the standard `on_failure` handler appends when a processor fails.
const PROCESSOR_FAILURE_PATTERN = /Processor '[^']+'/;

/**
 * Returns the error text of a simulated document whose failure the pipeline's `on_failure`
 * handled, or undefined when it didn't fail. An `error` field alone can be ordinary log data, so
 * a handled failure needs the `event.kind: pipeline_error` marker or the standard failure message.
 */
export const getHandledFailureText = (
  source: Record<string, unknown> | undefined
): string | undefined => {
  if (!source) return undefined;
  if (getFieldValue(source, 'event.kind') === 'pipeline_error') {
    return JSON.stringify(source.error ?? 'pipeline_error');
  }
  if (source.error === undefined || source.error === null) return undefined;
  const errorText = JSON.stringify(source.error);
  return PROCESSOR_FAILURE_PATTERN.test(errorText) ? errorText : undefined;
};

// The full standard message: "Processor '<type>' [with tag '<tag>'] in pipeline '<id>' failed with
// message '<message>'".
const STANDARD_FAILURE_MESSAGE_PATTERN =
  /^Processor '([^']+)'(?: with tag '[^']*')? in pipeline '[^']*' failed with message '([\s\S]*)'$/;

/**
 * A short, readable description of a handled failure, such as
 * `remove processor: field [a] not present as part of path [a]`, or undefined when the document
 * didn't fail.
 */
export const describeHandledFailure = (
  source: Record<string, unknown> | undefined
): string | undefined => {
  const errorText = getHandledFailureText(source);
  if (errorText === undefined || !source) return undefined;
  const message = getFieldValue(source, 'error.message');
  const messages = (Array.isArray(message) ? message : [message]).filter(
    (item): item is string => typeof item === 'string'
  );
  if (messages.length === 0) return errorText;
  return messages
    .map((item) => {
      const [, processorType, processorMessage] = STANDARD_FAILURE_MESSAGE_PATTERN.exec(item) ?? [];
      return processorType ? `${processorType} processor: ${processorMessage}` : item;
    })
    .join('; ');
};
