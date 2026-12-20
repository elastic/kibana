/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataSource, DataSourceType } from '../../../common';

/** A data source the wizard's dataset reads from. */
export class DataSourceClass {
  public readonly dataSource: DataSource;

  constructor(dataSource: DataSource) {
    this.dataSource = dataSource;
  }

  public get name(): string {
    return this.dataSource.name;
  }

  public get type(): DataSourceType {
    return this.dataSource.type;
  }
}
