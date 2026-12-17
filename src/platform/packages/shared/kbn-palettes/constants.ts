/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const DEFAULT_FALLBACK_PALETTE = 'default' as const;

export const EUI_THEME_AMSTERDAM = 'EUI_THEME_AMSTERDAM';
export const EUI_THEME_BOREALIS = 'EUI_THEME_BOREALIS';

const semantic = {
  /**
   * Log level palette
   */
  LogLevel: 'log_level' as const,
  /**
   * Severity palette
   */
  Severity: 'severity' as const,
};

const categorical = {
  /**
   * Default kibana theme (currently 12 colors, aliased by `Elastic12`).
   */
  Default: DEFAULT_FALLBACK_PALETTE,
  /**
   * 12-color Elastic categorical palette (currently aliased to `Default`).
   */
  Elastic12: 'elastic_12' as const,
  /**
   * Variant of Default palette for line charts: dark tones first, red/yellow swapped
   * (currently 12 colors, aliased by `ElasticLines12`).
   */
  ElasticLines: 'elastic_lines' as const,
  /**
   * 12-color Elastic line palette (currently aliased to `ElasticLines`).
   */
  ElasticLines12: 'elastic_lines_12' as const,
  /**
   * Neutral palette
   */
  Neutral: 'neutral' as const,

  // ---- Legacy Palettes ----
  /**
   * Original 10-color Elastic categorical palette, from before the vis palette was extended.
   */
  Elastic10: 'elastic_10' as const,
  /**
   * Original 10-color line palette, kept so saved charts render unchanged.
   */
  ElasticLineOptimizedLegacy: 'elastic_line_optimized' as const,
  /**
   * Alias for `ElasticLineOptimizedLegacy` (10-color Elastic line palette).
   */
  ElasticLines10: 'elastic_lines_10' as const,
  /**
   * Kibana legacy theme v7 to v9
   */
  Kibana7: 'eui_amsterdam' as const,
  /**
   * Kibana behind text legacy theme v7 to v9
   */
  Kibana7BehindText: 'behind_text' as const,
  /**
   * Kibana legacy theme v4 to v7
   */
  Kibana4: 'kibana_v7_legacy' as const,
  /**
   * Elastic classic color palette
   */
  ElasticClassic: 'elastic_brand_2023' as const,
};

const gradient = {
  Cool: 'cool' as const,
  Gray: 'gray' as const,
  Red: 'red' as const,
  Green: 'green' as const,
  Warm: 'warm' as const,
  Temperature: 'temperature' as const,
  Complementary: 'complementary' as const,
  Status: 'status' as const,
  CompareTo: 'compare_to' as const,
};

/**
 * Enum of all kbn palette ids, including by type
 */
export const KbnPalette = {
  // Categorical palettes
  ...categorical,

  // Gradient palettes
  ...gradient,

  // Semantic palettes
  ...semantic,

  // ---- Deprecated palettes ----
  /**
   * Amsterdam theme
   * @deprecated use `KbnPalette.kibana7`
   */
  Amsterdam: 'eui_amsterdam_color_blind' as const,
};
