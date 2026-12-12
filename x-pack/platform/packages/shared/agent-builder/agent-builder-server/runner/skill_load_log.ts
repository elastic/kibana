/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A skill loaded during the run, and the tool call that loaded it. */
export interface SkillLoad {
  skill_id: string;
  /** The tool call that loaded the skill: `load_skill`, or a read of its SKILL.md. */
  tool_call_id: string;
}

/**
 * The skills loaded during a run, recorded as they are loaded and drained by the run into
 * `skill_loaded` timeline events.
 */
export interface SkillLoadLog {
  /** Records a skill load. */
  record(load: SkillLoad): void;
  /**
   * Returns the recorded loads the filter accepts (all of them without a filter), in the order
   * they were recorded, and forgets them. The others stay recorded.
   */
  drain(filter?: (load: SkillLoad) => boolean): SkillLoad[];
}
