/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiDelayRender, EuiSkeletonText } from '@elastic/eui';
import React from 'react';
import type { WorkflowFormProps } from '@kbn/workflows-form-renderer';

/**
 * RJSF is large, and several surfaces draw forms: the form editor and the resume modal. Every one
 * of them goes through THIS dynamic `import()`, so the form ships as one on-demand chunk.
 *
 * Never import `@kbn/workflows-form-renderer` as a value from anywhere else. A static import in a
 * chunk that also loads this boundary would put RJSF in 2+ chunks, and the optimizer then promotes
 * it into `shared-packages`, which is preloaded on every Kibana page.
 */
const LazyWorkflowFormContent = React.lazy(() =>
  import('@kbn/workflows-form-renderer').then((module) => ({ default: module.WorkflowFormContent }))
);

const FormSkeleton = () => (
  <EuiDelayRender delay={300}>
    <EuiSkeletonText lines={4} data-test-subj="workflowFormLoading" />
  </EuiDelayRender>
);

/** Draws a form definition as a real form. Shows a delayed skeleton while the chunk loads. */
export const WorkflowForm = (props: WorkflowFormProps) => (
  <React.Suspense fallback={<FormSkeleton />}>
    <LazyWorkflowFormContent {...props} />
  </React.Suspense>
);
