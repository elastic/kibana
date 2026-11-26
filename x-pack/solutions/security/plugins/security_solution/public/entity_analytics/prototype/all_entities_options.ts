/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext } from 'react';

/** What a prototype version can change on the All entities page. The defaults are v.0. */
export interface AllEntitiesPrototypeOptions {
  /** The standard Kibana date picker (as in Discover) instead of the three preset ranges. */
  kibanaDatePicker: boolean;
  /** "vs. previous period" under the tiles' counts instead of "vs. previous 7d". */
  genericComparisonLabel: boolean;
  /** The table's pin of a pinned entity in the text colour, as pinned fields in the alert flyout. */
  neutralPinnedIcon: boolean;
  /**
   * The records of an expanded resolved entity as the EA facelift prototype draws them: on the
   * subdued background, joined by lines in the plain border colour.
   */
  faceliftGroupRecordColors: boolean;
  /** The table's graph row action reads "Investigate in risk graph", not "Open entity graph". */
  riskGraphActionLabel: boolean;
  /**
   * "Hunt with AI" as the page header's primary action instead of a button over the tiles, and no
   * "Generate AI brief" there (the Overview's header has it).
   */
  huntWithAiInHeader: boolean;
}

const DEFAULT_OPTIONS: AllEntitiesPrototypeOptions = {
  kibanaDatePicker: false,
  genericComparisonLabel: false,
  neutralPinnedIcon: false,
  faceliftGroupRecordColors: false,
  riskGraphActionLabel: false,
  huntWithAiInHeader: false,
};

const AllEntitiesOptionsContext = createContext<AllEntitiesPrototypeOptions>(DEFAULT_OPTIONS);

export const AllEntitiesOptionsProvider = AllEntitiesOptionsContext.Provider;
export const useAllEntitiesOptions = () => useContext(AllEntitiesOptionsContext);
