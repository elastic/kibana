/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, omit } from 'lodash';
import type { StreamsUnit } from '@kbn/streams-schema';

type UnitConfiguration = StreamsUnit.Configuration;
type UnitDiagnostic = StreamsUnit.Diagnostic;
type Pipeline = UnitConfiguration['pipelines'][number];
type Component = UnitConfiguration['destinations'][number];

export interface UnitDraftLint {
  /** Mistakes the model has to fix before the draft is worth compiling. */
  errors: UnitDiagnostic[];
  /** Things a valid draft does that the user should hear about. */
  warnings: UnitDiagnostic[];
}

const problem = (
  severity: UnitDiagnostic['severity'],
  code: string,
  message: string
): UnitDiagnostic => ({ severity, code, message });

const routesOf = ({ config }: Pipeline) =>
  config.flatMap((entry) => (entry.name === 'routes' ? entry.value : []));

const sourceIdsOf = ({ config }: Pipeline): string[] =>
  config.flatMap((entry) => (entry.name === 'sources' ? entry.value : []));

const processorIdsOf = (pipeline: Pipeline): string[] => [
  ...pipeline.config.flatMap((entry) => (entry.name === 'processors' ? entry.value : [])),
  ...routesOf(pipeline).flatMap(({ processors = [] }) => processors),
];

const destinationIdsOf = (pipeline: Pipeline): string[] => [
  ...pipeline.config.flatMap((entry) => (entry.name === 'destinations' ? entry.value : [])),
  ...routesOf(pipeline).flatMap((route) =>
    'destinations' in route ? (route.destinations ?? []) : []
  ),
];

const byId = <T extends { id: string }>(items: readonly T[] = []): Map<string, T> =>
  new Map(items.map((item) => [item.id, item]));

const quoted = (ids: readonly string[]): string => ids.map((id) => `"${id}"`).join(', ');

/**
 * Processors the draft adds or changes with a config entry scoped to some signals. The Map's
 * processor form shows unscoped entries only, so the user could not see or change such a value.
 */
const findScopedProcessorEntries = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitDiagnostic[] => {
  const currentById = byId(current.processors);
  return (unit.processors ?? []).flatMap((processor) => {
    const scopedNames = (processor.config ?? []).flatMap(({ name, telemetry }) =>
      telemetry === undefined ? [] : [name]
    );
    if (scopedNames.length === 0 || isEqual(processor, currentById.get(processor.id))) {
      return [];
    }
    return [
      problem(
        'error',
        'scoped_processor_entry',
        `Processor "${processor.id}" has telemetry on its config entry ${[
          ...new Set(scopedNames),
        ].join(
          ', '
        )}. The Map cannot show a scoped entry of a processor. Remove telemetry from the entries, and when signals need different values add one processor per signal, each with only that signal in supported_telemetry.`
      ),
    ];
  });
};

/**
 * Processors that no pipeline and no route runs, so they would do nothing: ones the draft adds,
 * and ones the draft stops running and leaves behind. One that was idle on the Map already stays.
 */
const findUnusedProcessors = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitDiagnostic[] => {
  const used = new Set(unit.pipelines.flatMap(processorIdsOf));
  const usedBefore = new Set(current.pipelines.flatMap(processorIdsOf));
  const known = byId(current.processors);
  const unused = (unit.processors ?? [])
    .filter(({ id }) => !used.has(id) && (!known.has(id) || usedBefore.has(id)))
    .map(({ id }) => id);
  return unused.length === 0
    ? []
    : [
        problem(
          'error',
          'unused_processor',
          `No pipeline and no route runs the processors ${quoted(
            unused
          )}, so they do nothing and the Map does not show them. List each in the processors entry of a pipeline or of a route, or remove it.`
        ),
      ];
};

const isCredentialReference = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'credential' in value;

/**
 * What a component does, without what a rename changes: its id, its labels, and the names of
 * its credentials, which are derived from the id.
 */
const behaviourOf = (component: Component) => ({
  ...omit(component, ['id', 'name', 'description']),
  config: (component.config ?? []).map((entry) =>
    isCredentialReference(entry.value) ? { ...entry, value: { credential: '' } } : entry
  ),
});

/**
 * Components of the unit on the Map that come back under another id. Ids carry API keys,
 * endpoints, statistics and the position on the Map, so a rename loses them.
 */
const findRenamedIds = (unit: UnitConfiguration, current: UnitConfiguration): UnitDiagnostic[] => {
  const renamedIn = (before: readonly Component[] = [], after: readonly Component[] = []) => {
    const afterIds = new Set(after.map(({ id }) => id));
    const beforeIds = new Set(before.map(({ id }) => id));
    const added = after.filter(({ id }) => !beforeIds.has(id));
    return before.flatMap((component) => {
      if (afterIds.has(component.id)) {
        return [];
      }
      const behaviour = behaviourOf(component);
      const twin = added.find((candidate) => isEqual(behaviourOf(candidate), behaviour));
      return twin ? [`"${component.id}" became "${twin.id}"`] : [];
    });
  };
  const renamed = [
    ...renamedIn(current.sources, unit.sources),
    ...renamedIn(current.processors, unit.processors),
    ...renamedIn(current.destinations, unit.destinations),
  ];
  return renamed.length === 0
    ? []
    : [
        problem(
          'error',
          'renamed_id',
          `The id of an existing component changed: ${renamed.join(
            '; '
          )}. Keep the ids of the components that are on the Map. To rename a component, change its name and nothing else.`
        ),
      ];
};

const isChanged = (pipeline: Pipeline, current: UnitConfiguration): boolean =>
  !isEqual(
    pipeline,
    current.pipelines.find(({ id }) => id === pipeline.id)
  );

/**
 * Whether the rules of a pipeline send every signal to exactly the destinations a plain list of
 * those destinations would: no rule has a condition, a step of its own or another pipeline as
 * its target, and each destination ends up with the signals it supports.
 */
const routesOnlyRepeatDestinations = (pipeline: Pipeline, unit: UnitConfiguration): boolean => {
  const routes = routesOf(pipeline);
  if (
    routes.length === 0 ||
    routes.some(
      (route) =>
        (route.when !== undefined && route.when.trim() !== '') ||
        (route.processors ?? []).length > 0 ||
        !('destinations' in route)
    )
  ) {
    return false;
  }
  const destinations = byId(unit.destinations);
  const supports = (id: string, signal: string): boolean =>
    (destinations.get(id)?.supported_telemetry ?? []).some((supported) => supported === signal);
  const listed = [...new Set(destinationIdsOf(pipeline))];

  return pipeline.supported_telemetry.every((signal) => {
    const reached = new Set<string>();
    for (const route of routes) {
      const telemetry: readonly string[] | undefined = route.telemetry;
      if (telemetry !== undefined && !telemetry.includes(signal)) {
        continue;
      }
      const targets = 'destinations' in route ? (route.destinations ?? []) : [];
      targets.filter((id) => supports(id, signal)).forEach((id) => reached.add(id));
      if (route.action !== 'copy') {
        break;
      }
    }
    const expected = listed.filter((id) => supports(id, signal));
    return expected.length === reached.size && expected.every((id) => reached.has(id));
  });
};

/**
 * Pipelines the draft adds or changes whose rules do nothing a list of destinations would not
 * do. Each of them costs a routing node on the Map for no reason.
 */
const findNeedlessRouting = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitDiagnostic[] => {
  const needless = unit.pipelines
    .filter(
      (pipeline) => routesOnlyRepeatDestinations(pipeline, unit) && isChanged(pipeline, current)
    )
    .map(({ id }) => id);
  return needless.length === 0
    ? []
    : [
        problem(
          'error',
          'routing_not_needed',
          `The rules of ${quoted(
            needless
          )} have no condition and only split by signal, which needs no routing. Replace the routes entry with a destinations entry that lists the same destinations: each destination receives the signals it supports.`
        ),
      ];
};

/**
 * Processors of the unit on the Map that the draft removes while a new processor of the same
 * type runs in a pipeline that ran the removed one: the step was rewritten under a new id.
 */
const findReplacedProcessors = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitDiagnostic[] => {
  const drafted = byId(unit.processors);
  const known = byId(current.processors);
  const draftedPipelines = byId(unit.pipelines);
  const replaced = current.pipelines.flatMap((pipeline) => {
    const draftedPipeline = draftedPipelines.get(pipeline.id);
    if (!draftedPipeline) {
      return [];
    }
    const added = processorIdsOf(draftedPipeline).filter((id) => !known.has(id));
    return processorIdsOf(pipeline).flatMap((id) => {
      const removed = known.get(id);
      if (!removed || drafted.has(id)) {
        return [];
      }
      const successor = added.find((addedId) => drafted.get(addedId)?.type === removed.type);
      return successor ? [`"${id}" was replaced by "${successor}"`] : [];
    });
  });
  return replaced.length === 0
    ? []
    : [
        problem(
          'error',
          'replaced_processor',
          `An existing processor was rewritten under a new id: ${[...new Set(replaced)].join(
            '; '
          )}. To change what a processor does, change its config and keep its id. Remove a processor only when its step is no longer wanted.`
        ),
      ];
};

/**
 * Pipelines of the unit on the Map that the draft removes while a new pipeline takes over one
 * of their sources: the pipeline was rebuilt under a new id, which loses its place on the Map.
 */
const findReplacedPipelines = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitDiagnostic[] => {
  const draftedIds = new Set(unit.pipelines.map(({ id }) => id));
  const currentIds = new Set(current.pipelines.map(({ id }) => id));
  const addedPipelines = unit.pipelines.filter(({ id }) => !currentIds.has(id));
  const replaced = current.pipelines.flatMap((pipeline) => {
    if (draftedIds.has(pipeline.id)) {
      return [];
    }
    const sources = sourceIdsOf(pipeline);
    const successor = addedPipelines.find((added) =>
      sourceIdsOf(added).some((id) => sources.includes(id))
    );
    return successor ? [`"${pipeline.id}" was replaced by "${successor.id}"`] : [];
  });
  return replaced.length === 0
    ? []
    : [
        problem(
          'error',
          'replaced_pipeline',
          `An existing pipeline was rebuilt under a new id: ${replaced.join(
            '; '
          )}. Keep the pipeline under its id and change its entries. Add a new pipeline only for what the existing ones cannot carry.`
        ),
      ];
};

/** Sources and destinations the draft adds that no pipeline is wired to. */
const findUnconnectedComponents = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitDiagnostic[] => {
  const wiredSources = new Set(unit.pipelines.flatMap(sourceIdsOf));
  const wiredDestinations = new Set(unit.pipelines.flatMap(destinationIdsOf));
  const knownSources = byId(current.sources);
  const knownDestinations = byId(current.destinations);
  const sources = unit.sources
    .filter(({ id }) => !wiredSources.has(id) && !knownSources.has(id))
    .map(({ id }) => id);
  const destinations = unit.destinations
    .filter(({ id }) => !wiredDestinations.has(id) && !knownDestinations.has(id))
    .map(({ id }) => id);
  return [
    ...(sources.length > 0
      ? [
          problem(
            'warning',
            'unconnected_source',
            `The new sources ${quoted(sources)} are not connected to anything yet, so what they receive goes nowhere.`
          ),
        ]
      : []),
    ...(destinations.length > 0
      ? [
          problem(
            'warning',
            'unconnected_destination',
            `The new destinations ${quoted(destinations)} are not connected to anything yet, so they receive nothing.`
          ),
        ]
      : []),
  ];
};

/** Pipelines the draft adds or changes whose rules all have a condition, so the rest is dropped. */
const findDroppingPipelines = (
  unit: UnitConfiguration,
  current: UnitConfiguration
): UnitDiagnostic[] => {
  const dropping = unit.pipelines
    .filter((pipeline) => {
      const routes = routesOf(pipeline);
      return (
        routes.length > 0 &&
        routes.every(({ when }) => when !== undefined && when.trim() !== '') &&
        isChanged(pipeline, current)
      );
    })
    .map(({ id }) => id);
  return dropping.length === 0
    ? []
    : [
        problem(
          'warning',
          'records_dropped',
          `Records that match none of the rules of ${quoted(
            dropping
          )} are dropped, because no rule catches the rest.`
        ),
      ];
};

/**
 * Checks a draft for what the config distributor accepts and the Streams Map cannot show or the
 * user would not expect. It compares the draft with the unit on the Map, so what was already
 * there is never held against the draft.
 */
export const lintUnitDraft = ({
  unit,
  currentUnit,
}: {
  unit: UnitConfiguration;
  currentUnit: UnitConfiguration;
}): UnitDraftLint => ({
  errors: [
    ...findScopedProcessorEntries(unit, currentUnit),
    ...findUnusedProcessors(unit, currentUnit),
    ...findRenamedIds(unit, currentUnit),
    ...findReplacedProcessors(unit, currentUnit),
    ...findReplacedPipelines(unit, currentUnit),
    ...findNeedlessRouting(unit, currentUnit),
  ],
  warnings: [
    ...findUnconnectedComponents(unit, currentUnit),
    ...findDroppingPipelines(unit, currentUnit),
  ],
});
