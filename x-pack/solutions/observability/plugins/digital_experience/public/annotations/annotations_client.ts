/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup } from '@kbn/core/public';
import {
  ANNOTATIONS_API_PATH,
  toApplicationAnnotations,
  toCreateAnnotationBody,
} from '../../common/annotations';
import type {
  ApplicationAnnotation,
  FindAnnotationsResponse,
  NewAnnotation,
} from '../../common/annotations';

/** The annotations of an application that start within the range, earliest first. */
export const findAnnotations = async (
  http: HttpSetup,
  {
    serviceName,
    start,
    end,
    signal,
  }: { serviceName: string; start: string; end: string; signal?: AbortSignal }
): Promise<ApplicationAnnotation[]> => {
  const response = await http.get<FindAnnotationsResponse>(`${ANNOTATIONS_API_PATH}/find`, {
    query: { serviceName, start, end },
    signal,
  });
  return toApplicationAnnotations(response.items).filter(
    (annotation) => annotation.serviceName === serviceName
  );
};

export const createAnnotation = async (http: HttpSetup, annotation: NewAnnotation): Promise<void> => {
  await http.post(ANNOTATIONS_API_PATH, { body: JSON.stringify(toCreateAnnotationBody(annotation)) });
};

export const deleteAnnotation = async (http: HttpSetup, id: string): Promise<void> => {
  await http.delete(`${ANNOTATIONS_API_PATH}/${encodeURIComponent(id)}`);
};
