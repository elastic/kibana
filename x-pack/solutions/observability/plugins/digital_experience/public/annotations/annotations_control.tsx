/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ApplicationAnnotations } from './use_application_annotations';
import { AnnotationsButton, AnnotationsFlyout } from './annotations_flyout';

/** The button of the annotations and the flyout it opens, over the state of `useApplicationAnnotations`. */
export function AnnotationsControl({ annotations: state }: { annotations: ApplicationAnnotations }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <AnnotationsButton count={state.annotations.length} onClick={() => setIsOpen(true)} />
      {isOpen && (
        <AnnotationsFlyout
          annotations={state.annotations}
          loadError={state.error}
          onCreate={state.create}
          onRemove={state.remove}
          onClose={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
