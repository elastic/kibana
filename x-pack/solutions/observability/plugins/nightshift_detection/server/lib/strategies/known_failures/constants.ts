/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Id of the Known failures strategy; stamped on its signals and its rules' ownership tags. */
export const KNOWN_FAILURES_STRATEGY_ID = 'known_failures';

/**
 * The `source` Alerting v2 stamps on every document a rule run writes to `.rule-events`. Its own
 * constant is internal to the plugin, so it is repeated here for the stored series read.
 */
export const RULE_RUN_SOURCE = 'internal';

/** An Elasticsearch error can carry a whole response body; the log keeps the start of it. */
export const MAX_LOGGED_ERROR_LENGTH = 500;

/**
 * The `source` of the count documents the generator writes to `.rule-events` for minutes no rule
 * run counted: a new series' window, or the runs a rule missed.
 */
export const KNOWN_FAILURES_COUNTS_SOURCE =
  'elastic.nightshift_detection_engine.known_failures_counts';

/**
 * Every tunable of Known failures, in one place for the learning loop. `counted_minutes` and the
 * schedule are compiled into the rule, so tuning one gives the rules new ids and the reconciler
 * replaces them. The read takes only the watched rules' counts, so their series then warm up and
 * are counted again. The rest is only read by the generator.
 */
export const KNOWN_FAILURES_SETTINGS = {
  /**
   * Closed minutes the generator analyses, one count per minute, for its change point. Over 60
   * minutes `CHANGE_POINT` found neither a doubling nor a slow climb on the replay, and over 120 or
   * 180 it lost the climb. The rules do not read them: they store their counts, and one query a
   * tick rebuilds the window from them.
   */
  window_minutes: 360,
  /**
   * Closed minutes each rule run counts, below the minute still open: one more than
   * `rule_every_minutes`, so a run that starts in the next minute still leaves none unread, and the
   * newest minute of a run is counted again by the next one, with its late documents. Significant
   * events' match rules count the same minutes (`metric_series_contract.ts`).
   */
  counted_minutes: 6,
  /**
   * Fewest newest minutes a tick judges, ending at the series' newest stored minute. A tick also
   * judges from the previous tick's window, whichever starts first, and the minutes before it that a
   * breach looks back on to be confirmed.
   */
  newest_minutes: 7,
  /** Minutes before the newest ones that give the knowledge indicator's normal level. */
  baseline_minutes: 60,
  /** Last minutes whose median says whether a rise since the latest change point still holds. */
  recent_minutes: 15,
  /**
   * Oldest minutes of the window whose median is the earlier level. A climb too slow for
   * `CHANGE_POINT` to call a step or trend still shows as the last minutes standing above it.
   */
  earlier_minutes: 240,
  /** How often the rule runs, which is also how often the strategy reads the stored series. */
  rule_every_minutes: 5,
  /**
   * Minutes without a breached signal after which an event may close. Twice the schedule: a lasting
   * rise is reported once per run, so a shorter period would close its event between runs.
   */
  quiet_period_minutes: 10,
  /**
   * Minutes before a run's window the data start lookup reads from. A first document before the
   * window means the source had data when the window began, so its first minutes are only quiet,
   * and the minutes of a sparse index with no line in them are not taken for minutes without data.
   */
  data_start_lookback_minutes: 60,
  /** The baseline check of the prototype: when a minute's count is unusual for the hour before it. */
  baseline: {
    /** Scaled median absolute deviations above the median. */
    mad_k: 3,
    /** Fewest extra matches that count as unusual, so a flat hour does not flag one extra line. */
    min_delta: 3,
    /** Standard deviations of the count floor, which widens with the indicator's burstiness. */
    count_noise_k: 3,
    /** Most the count floor widens for burstiness, so one huge burst cannot hide everything. */
    max_dispersion: 25,
    /**
     * Times the median-and-deviation cut above which a minute of the hour is a spike, left out of
     * the mean and spread the count floor is built on.
     */
    trim_factor: 4,
  },
  /**
   * When an unusual minute opens an event. A single unusual minute does only when it is far above
   * the threshold, so a real spike is not delayed; otherwise a second one is needed within these
   * minutes. On the replay this took bursty noise from 9 and 13 false events to 0 and 1.
   */
  confirmation: {
    within_minutes: 3,
    /** How many times the threshold a single minute must reach to open an event on its own. */
    spike_factor: 2,
  },
  /** When the latest step or trend change is a rise that still holds. */
  lasting_rise: {
    max_pvalue: 0.05,
    /** Fewest minutes before the change, so the level before it is measured, not guessed. */
    min_before_minutes: 10,
    /** Fewest extra matches a minute the rise must add, whatever the level before it. */
    min_rise: 3,
  },
  /** When the last minutes stand above the window's oldest hours without a change point. */
  slow_rise: {
    /**
     * Times the lasting rise's smallest rise the climb must reach. Higher, because a median of 15
     * minutes against one of four hours is noisier than the levels around a change point.
     */
    factor: 2,
  },
} as const;
