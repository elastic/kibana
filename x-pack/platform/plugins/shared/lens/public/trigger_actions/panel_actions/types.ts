/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface PanelActionOptions {
  /** Called when the user runs the action */
  onExecute?: () => void;
  /** Title of the chart, when the embedded chart hides its own */
  title?: string;
}
