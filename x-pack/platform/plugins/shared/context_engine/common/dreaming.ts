/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** What fact, entity and attribute names may be made of. */
export const DREAMING_TYPE_PATTERN = /^[a-z0-9_]+$/;

export const DEFAULT_DREAMING_INTERVAL = '24h';
export const MIN_DREAMING_INTERVAL_MINUTES = 15;

export const MAX_DREAMING_INTERVAL_LENGTH = 16;
export const MAX_DREAMING_INSTRUCTIONS_LENGTH = 8192;
export const MAX_DREAMING_TYPE_LENGTH = 128;
export const MAX_DREAMING_TYPE_DESCRIPTION_LENGTH = 2048;
export const MAX_DREAMING_FACT_TYPES = 50;
export const MAX_DREAMING_ENTITY_TYPES = 50;
export const MAX_DREAMING_ENTITY_ATTRIBUTES = 50;
export const MAX_DREAMING_RELATIONSHIP_TYPES = 50;
export const MAX_DREAMING_CONNECTOR_ID_LENGTH = 256;
/** Max length of managed dreaming workflow ids in run, GET, and PUT responses. */
export const MAX_DREAMING_WORKFLOW_ID_LENGTH = 1024;

/** Type prefixes of the KIs dreaming writes: `fact.<fact type>` and `entity.<entity type>`. */
export const FACT_TYPE_PREFIX = 'fact.';
export const ENTITY_TYPE_PREFIX = 'entity.';

export const isDreamedKiType = (type: string): boolean =>
  type.startsWith(FACT_TYPE_PREFIX) || type.startsWith(ENTITY_TYPE_PREFIX);

/** The KI types of the memories dreaming reads. */
export const DREAMING_MEMORY_KI_TYPES: readonly string[] = [
  'memory.session_fact',
  'memory.session',
];

/** The KI type of a relationship between two facts or entities. */
export const RELATIONSHIP_KI_TYPE = 'memory.relationship';
/** The relationship type of a relationship KI, such as `member_of`. */
export const RELATIONSHIP_RELATION_ATTRIBUTE = 'relationship.relation';
/** `<from id>|<relationship type>|<to id>`, so queries can filter on either end. */
export const RELATIONSHIP_KEY_ATTRIBUTE = 'memory.key';
/** The built-in relationship type from a fact to an entity it is about. Configured types link two entities. */
export const ABOUT_RELATIONSHIP_TYPE = 'about';

/** How many memories a fact or entity was seen in. */
export const OCCURRENCES_ATTRIBUTE = 'memory.number_of_occurrences';
/** When the latest memory a fact or entity was seen in was recorded. */
export const LAST_SEEN_AT_ATTRIBUTE = 'memory.last_seen_at';
/** Who edited what a KI says through the KI update API. Automation then leaves its text alone. */
export const EDITED_BY_ATTRIBUTE = 'memory.edited_by';
/** When a person last edited what a KI says. */
export const EDITED_AT_ATTRIBUTE = 'memory.edited_at';

/** Maximum items in each list of a change set. */
export const MAX_DREAMING_CHANGE_SET_ITEMS = 200;
/** Maximum items in each list of a change set the dreaming model returns; those past the first MAX_DREAMING_CHANGE_SET_ITEMS are rejected. */
export const MAX_DREAMING_CHANGE_SET_INPUT_ITEMS = 1000;
/** Maximum memories one dreaming step takes. */
export const MAX_DREAMING_STEP_MEMORIES = 200;

/** Maximum access patterns on one entity or fact, and the bounds on their fields. */
export const MAX_DREAMING_ACCESS_PATTERNS = 5;
export const MAX_ACCESS_PATTERN_LABEL_LENGTH = 256;
export const MAX_ACCESS_PATTERN_RETURNS_LENGTH = 1024;
export const MAX_ACCESS_PATTERN_ESQL_LENGTH = 4096;

/**
 * Attribute keys dreaming writes on every entity for itself, so an entity type can't configure
 * them: the access pattern queries the ES|QL verifiers check, and the patterns as JSON.
 */
export const RESERVED_ENTITY_ATTRIBUTE_KEYS: readonly string[] = ['esql', 'access_patterns'];

export interface DreamingFactType {
  type: string;
  description?: string;
}

export interface DreamingEntityType {
  type: string;
  description?: string;
  /** Attribute keys, stored on the entity as they are, such as `tier`. */
  attributes?: string[];
}

/** Entity types. Entities are built only when `nodes` names at least one type. */
export interface DreamingEntities {
  nodes: DreamingEntityType[];
}

export interface DreamingRelationshipType {
  type: string;
  description?: string;
}

export const DEFAULT_MAINTENANCE_INTERVAL = '24h';
export const DEFAULT_MAINTENANCE_NEIGHBORS = 5;
export const MAX_MAINTENANCE_NEIGHBORS = 20;
export const DEFAULT_MAINTENANCE_SWEEP_SIZE = 200;
export const MAX_MAINTENANCE_SWEEP_SIZE = 1000;

export const MAINTENANCE_MODES = ['report', 'apply'] as const;
/** `report` lists the changes maintenance would make; `apply` makes them. */
export type MaintenanceMode = (typeof MAINTENANCE_MODES)[number];

export const MAINTENANCE_CONFLICT_RESOLUTIONS = [
  'review_all',
  'conservative',
  'balanced',
  'auto',
] as const;
/** Preset positions on the maintenance conflict resolution slider, from manual review to full auto. */
export type MaintenanceConflictResolution = (typeof MAINTENANCE_CONFLICT_RESOLUTIONS)[number];

export const DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION: MaintenanceConflictResolution = 'balanced';

export const MAINTENANCE_CONFLICT_POLICIES = ['none', 'changed_only', 'both'] as const;
/** Which contradiction labels maintenance may settle without human review. */
export type MaintenanceConflictPolicy = (typeof MAINTENANCE_CONFLICT_POLICIES)[number];

export const MAINTENANCE_CONFLICT_WINNERS = ['recency', 'occurrences', 'consistent'] as const;
/** How maintenance picks the winning fact when two facts conflict. */
export type MaintenanceConflictWinner = (typeof MAINTENANCE_CONFLICT_WINNERS)[number];

export const MAINTENANCE_CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;
/** How confident the maintenance model is that two facts contradict each other. */
export type MaintenanceConfidence = (typeof MAINTENANCE_CONFIDENCE_LEVELS)[number];

export const MAINTENANCE_TIE_POLICIES = ['needs_review', 'auto'] as const;
/** What maintenance does when two contradicting facts tie on sightings and recency. */
export type MaintenanceTiePolicy = (typeof MAINTENANCE_TIE_POLICIES)[number];

/**
 * Preset and per-dimension overrides for how maintenance handles contradictions. Overrides adjust
 * individual dimensions without changing `conflict_resolution`; letting person-edited facts win
 * conflicts is exclusive to the `auto` preset.
 */
export interface MaintenanceConflictOverrides {
  /** Slider preset from `review_all` (all conflicts go to review) to `auto` (settle all). */
  conflict_resolution?: MaintenanceConflictResolution;
  /** Advanced override for which contradiction labels auto-settle. */
  conflict_policy?: MaintenanceConflictPolicy;
  /** Advanced override for how the winning fact of a conflict is chosen. */
  conflict_winner?: MaintenanceConflictWinner;
  /** Advanced override for the minimum model confidence required to auto-settle. */
  min_confidence?: MaintenanceConfidence;
  /** Advanced override for how exact ties are handled. */
  on_tie?: MaintenanceTiePolicy;
}

/** How an AI index's memory is kept tidy: duplicates merged, contradictions and stale items fixed. */
export interface DreamingMaintenanceConfig extends MaintenanceConflictOverrides {
  /** Whether maintenance runs on its schedule. */
  enabled: boolean;
  /** Defaults to `report`. */
  mode?: MaintenanceMode;
  /** How often maintenance runs. Defaults to {@link DEFAULT_MAINTENANCE_INTERVAL}. */
  schedule?: { interval: string };
  /** How many similar items each reviewed item is compared with. */
  neighbors?: number;
  /** How many unchanged items each run also reviews, so every item is reviewed in time. */
  sweep_size?: number;
}

export type ResolvedMaintenanceConfig = Required<
  Pick<DreamingMaintenanceConfig, 'enabled' | 'mode' | 'neighbors' | 'sweep_size'>
> & {
  schedule: { interval: string };
} & MaintenanceConflictOverrides;

/** The maintenance config with its defaults filled in. */
export const maintenanceConfigOf = (
  maintenance: DreamingMaintenanceConfig | undefined
): ResolvedMaintenanceConfig => ({
  enabled: maintenance?.enabled ?? false,
  mode: maintenance?.mode ?? 'report',
  schedule: { interval: maintenance?.schedule?.interval ?? DEFAULT_MAINTENANCE_INTERVAL },
  neighbors: maintenance?.neighbors ?? DEFAULT_MAINTENANCE_NEIGHBORS,
  sweep_size: maintenance?.sweep_size ?? DEFAULT_MAINTENANCE_SWEEP_SIZE,
  ...(maintenance?.conflict_resolution !== undefined && {
    conflict_resolution: maintenance.conflict_resolution,
  }),
  ...(maintenance?.conflict_policy !== undefined && {
    conflict_policy: maintenance.conflict_policy,
  }),
  ...(maintenance?.conflict_winner !== undefined && {
    conflict_winner: maintenance.conflict_winner,
  }),
  ...(maintenance?.min_confidence !== undefined && {
    min_confidence: maintenance.min_confidence,
  }),
  ...(maintenance?.on_tie !== undefined && { on_tie: maintenance.on_tie }),
});

export interface ResolvedMaintenanceConflictSettings {
  conflict_policy: MaintenanceConflictPolicy;
  conflict_winner: MaintenanceConflictWinner;
  min_confidence: MaintenanceConfidence;
  on_tie: MaintenanceTiePolicy;
  person_edited_wins_conflict: boolean;
}

const CONFLICT_PRESETS: Readonly<
  Record<MaintenanceConflictResolution, ResolvedMaintenanceConflictSettings>
> = {
  review_all: {
    conflict_policy: 'none',
    conflict_winner: 'recency',
    min_confidence: 'high',
    on_tie: 'needs_review',
    person_edited_wins_conflict: false,
  },
  conservative: {
    conflict_policy: 'changed_only',
    conflict_winner: 'recency',
    min_confidence: 'high',
    on_tie: 'needs_review',
    person_edited_wins_conflict: false,
  },
  balanced: {
    conflict_policy: 'both',
    conflict_winner: 'recency',
    min_confidence: 'high',
    on_tie: 'needs_review',
    person_edited_wins_conflict: false,
  },
  auto: {
    conflict_policy: 'both',
    conflict_winner: 'recency',
    min_confidence: 'low',
    on_tie: 'auto',
    person_edited_wins_conflict: true,
  },
};

/** Expands the conflict resolution preset and applies any explicit knob overrides. */
export const conflictSettingsOf = (
  maintenance?: MaintenanceConflictOverrides,
  overrides?: MaintenanceConflictOverrides
): ResolvedMaintenanceConflictSettings => {
  const presetOverridden = overrides?.conflict_resolution !== undefined;
  const resolution =
    overrides?.conflict_resolution ??
    maintenance?.conflict_resolution ??
    DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION;
  const base = CONFLICT_PRESETS[resolution];
  const saved = presetOverridden ? undefined : maintenance;
  return {
    conflict_policy: overrides?.conflict_policy ?? saved?.conflict_policy ?? base.conflict_policy,
    conflict_winner: overrides?.conflict_winner ?? saved?.conflict_winner ?? base.conflict_winner,
    min_confidence: overrides?.min_confidence ?? saved?.min_confidence ?? base.min_confidence,
    on_tie: overrides?.on_tie ?? saved?.on_tie ?? base.on_tie,
    person_edited_wins_conflict: base.person_edited_wins_conflict,
  };
};

/**
 * What an AI index learns from its memories: facts, entities, and the relationships between them.
 * A kind with no types configured is not built.
 */
export interface AiIndexDreamingConfig {
  /** Whether dreaming runs on its schedule. */
  enabled: boolean;
  /** How often dreaming runs. Defaults to {@link DEFAULT_DREAMING_INTERVAL}. */
  schedule?: { interval: string };
  /** What dreaming is told about the AI index: what it holds, and what to record or skip. */
  instructions?: string;
  /** The AI connector dreaming prompts. Missing: Context Engine's default model. */
  connector_id?: string;
  /**
   * How long, in minutes, transcript dreaming leaves events it has just saved for the next run,
   * so a turn still running is not read half way. 1 to 60. Missing: 5.
   */
  settle_minutes?: number;
  /** Fact types to build. Missing or empty: no facts. */
  facts?: DreamingFactType[] | null;
  /** Entity types. Missing: no entities. */
  entities?: DreamingEntities | null;
  /**
   * Relationship types linking two entities. Missing or empty: no relationships. When set, facts
   * also link to the entities they are about, with the built-in `about` type.
   */
  relationships?: DreamingRelationshipType[] | null;
  /** Missing: maintenance does not run. */
  maintenance?: DreamingMaintenanceConfig;
}

/** The parts of a dreaming config that say what it builds. */
export type DreamingTypesConfig = Pick<
  AiIndexDreamingConfig,
  'facts' | 'entities' | 'relationships'
>;

/** Response of `GET` and `PUT /internal/context_engine/ai_index/{aiIndexId}/dreaming`. */
export interface GetAiIndexDreamingResponse {
  dreaming: AiIndexDreamingConfig;
  /**
   * Ids of the workflows dreaming runs for the AI index, in the order their runs are shown.
   * Empty while dreaming is off.
   */
  workflow_ids: string[];
}

/** Response of `POST /internal/context_engine/ai_index/{aiIndexId}/dreaming/run`. */
export interface RunAiIndexDreamingResponse {
  executions: Array<{ workflow_id: string; execution_id: string }>;
  /** Ids of the workflows that failed to start. */
  failed: string[];
  /** Ids of workflows skipped because a run was already in progress. */
  skipped: string[];
}

/** The dreaming config of an AI index that never configured it. */
export const DREAMING_DISABLED: AiIndexDreamingConfig = { enabled: false };

/** The fact, entity and relationship types a config builds. */
export interface DreamingTypes {
  facts: DreamingFactType[];
  entities: DreamingEntityType[];
  relationships: DreamingRelationshipType[];
}

export const dreamingTypesOf = ({
  facts,
  entities,
  relationships,
}: DreamingTypesConfig): DreamingTypes => {
  const nodes = entities?.nodes ?? [];
  return {
    facts: facts ?? [],
    entities: nodes,
    relationships: nodes.length > 0 ? (relationships ?? []) : [],
  };
};

/**
 * Whether an AI index's dreaming config is set up, on or off. `enabled` only decides whether
 * dreaming runs on its schedule.
 */
export const isDreamingConfigured = (dreaming: AiIndexDreamingConfig | undefined): boolean =>
  dreaming !== undefined && (dreaming.enabled || dreamingBuildsAnything(dreaming));

const DREAMING_AUTOMATION_WORKFLOW_ID_PREFIXES: readonly string[] = [
  'system-context-engine-dreaming-',
  'system-context-engine-transcript-dreaming-',
  'system-context-engine-relationships-',
];

/** Whether a workflow id is one of the workflows dreaming attaches to an AI index. */
export const isDreamingWorkflowId = (workflowId: string): boolean =>
  DREAMING_AUTOMATION_WORKFLOW_ID_PREFIXES.some((prefix) => workflowId.startsWith(prefix));

/** Whether an automation is one of the workflows dreaming attaches to an AI index. */
export const isDreamingAutomation = ({ type, value }: { type: string; value: string }): boolean =>
  type === 'workflow' && isDreamingWorkflowId(value);

/** Whether a config builds anything at all: at least one fact or entity type. */
export const dreamingBuildsAnything = (config: DreamingTypesConfig): boolean => {
  const { facts, entities } = dreamingTypesOf(config);
  return facts.length > 0 || entities.length > 0;
};

/** Whether a dreaming config is on and builds something, so its workflows are installed and can run. */
export const isDreamingOn = (dreaming: AiIndexDreamingConfig | undefined): boolean =>
  dreaming?.enabled === true && dreamingBuildsAnything(dreaming);

const findDuplicate = (values: readonly string[]): string | undefined =>
  values.find((value, position) => values.indexOf(value) !== position);

/**
 * What is wrong with a config beyond the shape of its fields, or `undefined` when nothing is: a
 * type named twice, or an attribute listed twice.
 */
export const validateDreamingTypes = ({
  facts,
  entities,
  relationships,
}: DreamingTypesConfig): string | undefined => {
  const duplicateFact = findDuplicate((facts ?? []).map(({ type }) => type));
  if (duplicateFact !== undefined) {
    return `Fact type '${duplicateFact}' is listed twice.`;
  }
  const nodes = entities?.nodes ?? [];
  const duplicateEntity = findDuplicate(nodes.map(({ type }) => type));
  if (duplicateEntity !== undefined) {
    return `Entity type '${duplicateEntity}' is listed twice.`;
  }
  for (const { type, attributes } of nodes) {
    const duplicateAttribute = findDuplicate(attributes ?? []);
    if (duplicateAttribute !== undefined) {
      return `Entity type '${type}' lists attribute '${duplicateAttribute}' twice.`;
    }
  }
  const relationshipTypes = (relationships ?? []).map(({ type }) => type);
  if (relationshipTypes.includes(ABOUT_RELATIONSHIP_TYPE)) {
    return `Relationship type '${ABOUT_RELATIONSHIP_TYPE}' is built in.`;
  }
  const duplicateRelationship = findDuplicate(relationshipTypes);
  if (duplicateRelationship !== undefined) {
    return `Relationship type '${duplicateRelationship}' is listed twice.`;
  }
  return undefined;
};

/** What is wrong with a config as a whole, or `undefined` when nothing is. */
export const validateDreamingConfig = (
  config: DreamingTypesConfig & Pick<AiIndexDreamingConfig, 'maintenance'>
): string | undefined => {
  const typesError = validateDreamingTypes(config);
  if (typesError !== undefined) {
    return typesError;
  }
  if (config.maintenance?.enabled && !dreamingBuildsAnything(config)) {
    return 'Maintenance needs at least one fact or entity type to maintain.';
  }
  return undefined;
};
