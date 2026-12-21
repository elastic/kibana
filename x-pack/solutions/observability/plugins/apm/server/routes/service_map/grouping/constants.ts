/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttributeGroupingSource, ServiceGroupingMetrics } from '@kbn/apm-types';

// Starting points from the prototype, to tune on real estates.

/** Below this many services the map is not grouped. */
export const SERVICE_GROUPING_MIN_SERVICES = 100;
/**
 * Grouping by name prefix is offered only when it finds at least this many groups, the group of
 * services with no prefix not counted: a single group holds everything, or splits the map in two
 * with the services that have no prefix.
 */
export const NAME_PREFIX_MIN_GROUPS = 2;

export const SHARED_GROUP_ID = 'shared';
export const NOT_CONNECTED_GROUP_ID = 'notConnected';
export const NO_VALUE_GROUP_ID = 'noValue';
export const NO_SAVED_GROUP_ID = 'noSavedGroup';

/** A service called by at least this share of the estate is shared. */
export const SHARED_MIN_CALLER_SHARE = 0.25;
/** A service with more neighbours than the mean plus this many standard deviations is shared. */
export const SHARED_NEIGHBOUR_STANDARD_DEVIATIONS = 3;
/**
 * A service needs at least this many times the median number of neighbours to be shared for its
 * neighbours. Neighbour counts are skewed, so by chance a few ordinary services sit above the mean
 * plus a few standard deviations.
 */
export const SHARED_MIN_NEIGHBOURS_MEDIAN_MULTIPLE = 3;
/**
 * A service needs at least this many neighbours to be shared for its neighbours, however few the
 * rest have.
 */
export const SHARED_MIN_NEIGHBOURS = 10;
/**
 * Only services with at least this many neighbours count towards the typical number of
 * neighbours. In a map where each team is a gateway calling its own backends, the backends have a
 * single neighbour; counted, they would make every team's gateway look like an outlier.
 */
export const SHARED_TYPICAL_MIN_NEIGHBOURS = 2;
/**
 * At most this share of the estate is shared for its neighbours. Services called by many are
 * shared however many there are.
 */
export const SHARED_MAX_SHARE = 0.05;

/** A piece of the call graph this small, cut off from the rest, is not connected. */
export const NOT_CONNECTED_MAX_PIECE_SIZE = 3;

/**
 * Resolutions tried when inferring groups, from the finest to the coarsest: the order the sweep
 * runs them in, so it can stop early. Higher values give more, smaller groups.
 */
export const INFERENCE_RESOLUTIONS = [4, 2, 1, 0.5, 0.25, 0.1] as const;
/**
 * More groups than this don't count as readable. Set for the largest map grouping is built for,
 * 10,000 services: in groups of at most `MAX_GROUP_SIZE` (150), they need 67 groups, so any lower
 * maximum would leave no run readable at that size. It only makes a readable run possible there,
 * with nearly every group full: most maps that large still fall back to the run with no group too
 * large. It isn't a measure of how many groups people can read on screen, which is still to tune.
 * Scoring also fails a strategy with more groups than this, catch-alls aside.
 */
export const READABLE_MAX_GROUPS = 67;
/**
 * No group found from calls or name prefix should hold more than this share of the services on the
 * map, shared and not connected included. Scoring also fails a strategy whose largest group holds
 * more than this share of the services on the map, whatever the strategy.
 */
export const READABLE_MAX_LARGEST_GROUP_SHARE = 0.4;
/** A group with at least this share of its calls inside it is self-contained. */
export const SELF_CONTAINED_CALL_SHARE = 0.5;
/** A run is preferred when at least this share of its groups is self-contained. */
export const SELF_CONTAINED_GROUP_SHARE = 0.9;
/** Groups this small join the neighbouring group they share the most calls with. */
export const TINY_GROUP_MAX_SIZE = 2;

/**
 * Groups found from calls or name prefix are split above this many services. Best effort: a group
 * for which splitting doesn't produce parts that are large enough stays whole, even above this
 * size.
 */
export const MAX_GROUP_SIZE = 150;
/** Resolutions tried when splitting a group that is too large. */
export const SPLIT_RESOLUTIONS = [1, 2, 4, 8, 16] as const;
/** A group is split again at most this many times. */
export const MAX_SPLIT_DEPTH = 4;
/**
 * A run, when picking a resolution, or a split of a large group is rejected when more than this
 * share of its services lands in tiny parts: a large group beats a map broken into fragments.
 */
export const MAX_TINY_PART_SHARE = 0.3;
/** Parts this small count as tiny when judging a run or a split. */
export const TINY_PART_MAX_SIZE = 3;

/**
 * A strategy fails when less than this share of the map's services is in a group that isn't a
 * catch-all.
 */
export const SCORING_MIN_COVERAGE = 0.6;
/** A strategy fails with fewer groups than this, catch-alls aside. */
export const SCORING_MIN_GROUPS = 5;
/** A strategy fails when more than this share of the services it covers is alone in its group. */
export const SCORING_MAX_SINGLETON_SHARE = 0.3;
/**
 * A strategy fails when less than this share of the calls covered services make stays inside their
 * group.
 */
export const SCORING_MIN_LOCALITY = 0.5;
/**
 * Group counts that read comfortably, catch-alls aside. Outside them, a strategy loses score the
 * further it is, by the doubling.
 */
export const SCORING_COMFORTABLE_MIN_GROUPS = 7;
export const SCORING_COMFORTABLE_MAX_GROUPS = 50;
/**
 * The score of a strategy with no groups, every service in a catch-all, so it reads as unusable.
 * Any strategy with groups scores higher on the maps grouping is built for, up to 10,000 services.
 */
export const SCORING_NO_GROUPS_SCORE = -1;
export const SCORING_NO_GROUPS_METRICS: ServiceGroupingMetrics = {
  coverage: 0,
  locality: 0,
  modularity: 0,
  balance: 0,
  groupCount: 0,
  largestGroupShare: 0,
  singletonShare: 0,
};
/** How much each measure adds to a strategy's score, or takes from it. */
export const SCORING_WEIGHTS = {
  locality: 0.45,
  modularity: 0.3,
  balance: 0.25,
  coverage: 0.2,
  groupCountOutOfRange: 0.1,
} as const;

/**
 * A passing attribute is shown automatically over grouping by calls when it scores at most this
 * much less: people recognise an attribute's groups, so we slightly favour them for automatic
 * display.
 */
export const ATTRIBUTE_MARGIN = 0.05;
/**
 * Breaks exact ties between the attributes shown automatically: the lower rank wins. Every
 * attribute needs a rank, so a new one can't win ties by being left out.
 */
export const ATTRIBUTE_TIE_RANK: Readonly<Record<AttributeGroupingSource, number>> = {
  'service.namespace': 0,
  'kubernetes.namespace': 1,
  namePrefix: 2,
};

/**
 * Safety limit: community detection stops merging groups after this many
 * levels. Each level at least halves the groups in practice, so real estates stop well before.
 */
export const COMMUNITY_DETECTION_MAX_LEVELS = 20;
/**
 * Safety limit: services stop moving between groups after this many passes,
 * in case rounding errors make two groups trade a service back and forth.
 */
export const COMMUNITY_DETECTION_MAX_PASSES = 50;
/** A move must gain more than this, so a rounding error doesn't count as an improvement. */
export const COMMUNITY_DETECTION_GAIN_TOLERANCE = 1e-12;
