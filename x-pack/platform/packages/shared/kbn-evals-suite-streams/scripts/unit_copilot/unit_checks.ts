/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import YAML from 'yaml';
import type { StreamsUnit } from '@kbn/streams-schema';

export type EvaluatedUnit = StreamsUnit.Configuration;
type Pipeline = EvaluatedUnit['pipelines'][number];
type Component = EvaluatedUnit['destinations'][number];

/** Says what a draft is missing, or nothing when the draft holds it. */
export type UnitCheck = (unit: EvaluatedUnit) => string | undefined;

/** One routing rule, with the pipeline it belongs to and its position among that pipeline's rules. */
export interface RouteView {
  pipelineId: string;
  position: number;
  when: string;
  action: 'move' | 'copy';
  processors: string[];
  destinations: string[];
  pipelines: string[];
}

const check =
  (description: string, holds: (unit: EvaluatedUnit) => boolean): UnitCheck =>
  (unit) =>
    holds(unit) ? undefined : description;

const processorIdsOf = ({ config }: Pipeline): string[] =>
  config.flatMap((entry) => (entry.name === 'processors' ? entry.value : []));

const destinationIdsOf = ({ config }: Pipeline): string[] =>
  config.flatMap((entry) => (entry.name === 'destinations' ? entry.value : []));

/** Every routing rule of the unit, in the order its pipeline evaluates them. */
export const routesOf = ({ pipelines }: EvaluatedUnit): RouteView[] =>
  pipelines.flatMap((pipeline) =>
    pipeline.config
      .flatMap((entry) => (entry.name === 'routes' ? entry.value : []))
      .map((route, position) => ({
        pipelineId: pipeline.id,
        position,
        when: route.when ?? '',
        action: route.action ?? 'move',
        processors: route.processors ?? [],
        destinations: 'destinations' in route ? (route.destinations ?? []) : [],
        pipelines: 'pipelines' in route ? (route.pipelines ?? []) : [],
      }))
  );

const indicesOf = ({ config = [] }: Component): string[] =>
  config.flatMap(({ name, value }) =>
    name === 'index' && typeof value === 'string' ? [value] : []
  );

const destinationIdsWritingTo = ({ destinations }: EvaluatedUnit, index: string): string[] =>
  destinations.flatMap((destination) =>
    indicesOf(destination).includes(index) ? [destination.id] : []
  );

const includesAll = (text: string, fragments: readonly string[]): boolean =>
  fragments.every((fragment) => text.includes(fragment));

/** Rules that send records to a destination writing to `index`. */
const routesToIndex = (unit: EvaluatedUnit, index: string): RouteView[] => {
  const ids = destinationIdsWritingTo(unit, index);
  return routesOf(unit).filter(({ destinations }) => destinations.some((id) => ids.includes(id)));
};

const typesOf = (components: ReadonlyArray<{ type: string }> = []): string[] =>
  components.map(({ type }) => type);

export const hasSourceOfType = (type: string): UnitCheck =>
  check(`no ${type} source`, ({ sources }) => typesOf(sources).includes(type));

export const hasNoSourceOfType = (type: string): UnitCheck =>
  check(`has a ${type} source`, ({ sources }) => !typesOf(sources).includes(type));

export const hasDestinationOfType = (type: string): UnitCheck =>
  check(`no ${type} destination`, ({ destinations }) => typesOf(destinations).includes(type));

export const hasNoDestinationOfType = (type: string): UnitCheck =>
  check(`has a ${type} destination`, ({ destinations }) => !typesOf(destinations).includes(type));

export const hasProcessorOfType = (...anyOf: string[]): UnitCheck =>
  check(`no processor of type ${anyOf.join(' or ')}`, ({ processors }) =>
    typesOf(processors).some((type) => anyOf.includes(type))
  );

export const hasDestinationWritingTo = (index: string): UnitCheck =>
  check(
    `no destination writes to ${index}`,
    (unit) => destinationIdsWritingTo(unit, index).length > 0
  );

/** A rule whose condition holds every fragment sends records to `index`, with the given action. */
export const routesToIndexWhen = (
  index: string,
  whenIncludes: readonly string[],
  action: 'move' | 'copy' = 'move'
): UnitCheck =>
  check(
    `no ${action} rule with ${whenIncludes.join(' and ') || 'no condition'} sends records to ${index}`,
    (unit) =>
      routesToIndex(unit, index).some(
        (route) => route.action === action && includesAll(route.when, whenIncludes)
      )
  );

/** The rules to these indices are evaluated in this order, in one pipeline. */
export const routesInOrder = (...indices: string[]): UnitCheck =>
  check(`rules are not in the order ${indices.join(', ')}`, (unit) => {
    const positions = indices.map((index) => routesToIndex(unit, index)[0]);
    return positions.every(
      (route, at) =>
        route !== undefined &&
        (at === 0 ||
          (route.pipelineId === positions[at - 1]?.pipelineId &&
            route.position > (positions[at - 1]?.position ?? -1)))
    );
  });

/** Every pipeline that routes ends in a rule without a condition. */
export const everyRoutingPipelineHasCatchAll: UnitCheck = check(
  'a routing pipeline has no catch-all rule',
  (unit) => {
    const routes = routesOf(unit);
    return [...new Set(routes.map(({ pipelineId }) => pipelineId))].every((pipelineId) =>
      routes.some((route) => route.pipelineId === pipelineId && route.when === '')
    );
  }
);

/** No pipeline that routes has a rule without a condition, so unmatched records are dropped. */
export const hasNoCatchAll: UnitCheck = check(
  'a rule without a condition catches the rest',
  (unit) => routesOf(unit).every(({ when }) => when !== '')
);

export const hasNoRoutes: UnitCheck = check(
  'the unit routes',
  (unit) => routesOf(unit).length === 0
);

export const hasRoutes: UnitCheck = check(
  'the unit has no routing rules',
  (unit) => routesOf(unit).length > 0
);

/** Some pipeline runs processors of these types in this order, not necessarily next to each other. */
export const runsProcessorsInOrder = (...types: string[]): UnitCheck =>
  check(`no pipeline runs ${types.join(', then ')}`, ({ pipelines, processors = [] }) => {
    const typeById = new Map(processors.map(({ id, type }) => [id, type]));
    return pipelines.some((pipeline) => {
      const ran = processorIdsOf(pipeline).map((id) => typeById.get(id));
      let from = 0;
      return types.every((type) => {
        const at = ran.indexOf(type, from);
        from = at + 1;
        return at >= 0;
      });
    });
  });

/** Every processor of the unit is run by a pipeline or a rule. */
export const everyProcessorIsUsed: UnitCheck = (unit) => {
  const used = new Set([
    ...unit.pipelines.flatMap(processorIdsOf),
    ...routesOf(unit).flatMap(({ processors }) => processors),
  ]);
  const unused = (unit.processors ?? []).filter(({ id }) => !used.has(id)).map(({ id }) => id);
  return unused.length > 0 ? `processors nothing runs: ${unused.join(', ')}` : undefined;
};

/** Every destination of the unit receives records from a pipeline or a rule. */
export const everyDestinationIsFed: UnitCheck = (unit) => {
  const fed = new Set([
    ...unit.pipelines.flatMap(destinationIdsOf),
    ...routesOf(unit).flatMap(({ destinations }) => destinations),
  ]);
  const unfed = unit.destinations.filter(({ id }) => !fed.has(id)).map(({ id }) => id);
  return unfed.length > 0 ? `destinations nothing feeds: ${unfed.join(', ')}` : undefined;
};

/** No config entry of a processor is scoped to some signals, which the Map's form cannot show. */
export const hasNoScopedProcessorEntries: UnitCheck = check(
  'a processor has a config entry scoped with telemetry',
  ({ processors = [] }) =>
    processors.every(({ config = [] }) => config.every(({ telemetry }) => telemetry === undefined))
);

export const yamlIncludes =
  (...fragments: string[]): UnitCheck =>
  (unit) => {
    const yaml = YAML.stringify(unit);
    const missing = fragments.filter((fragment) => !yaml.includes(fragment));
    return missing.length > 0 ? `not in the unit: ${missing.join(', ')}` : undefined;
  };

export const yamlExcludes =
  (...fragments: string[]): UnitCheck =>
  (unit) => {
    const yaml = YAML.stringify(unit);
    const present = fragments.filter((fragment) => yaml.includes(fragment));
    return present.length > 0 ? `in the unit: ${present.join(', ')}` : undefined;
  };

export const hasPipelineCount = (count: number): UnitCheck =>
  check(`the unit does not have ${count} pipelines`, ({ pipelines }) => pipelines.length === count);

/** The pipeline runs this many processors itself, in one processing node. */
export const pipelineRunsProcessors = (pipelineId: string, count: number): UnitCheck =>
  check(`${pipelineId} does not run ${count} processors in one node`, ({ pipelines }) =>
    pipelines.some(
      (pipeline) => pipeline.id === pipelineId && processorIdsOf(pipeline).length === count
    )
  );

export const hasComponent = (id: string): UnitCheck =>
  check(`${id} is not in the unit`, ({ sources, processors = [], destinations, pipelines }) =>
    [...sources, ...processors, ...destinations, ...pipelines].some(
      (component) => component.id === id
    )
  );

export const hasNoComponent = (id: string): UnitCheck =>
  check(`${id} is still in the unit`, (unit) => hasComponent(id)(unit) !== undefined);

/** A destination or source keeps its id and carries this name. */
export const isNamed = (id: string, name: string): UnitCheck =>
  check(`${id} is not named ${name}`, ({ sources, destinations }) =>
    [...sources, ...destinations].some(
      (component) => component.id === id && component.name === name
    )
  );

/**
 * What an edit did to the unit it started from, beyond what the instruction allows: components
 * it removed, and components it changed.
 */
export const findUnaskedChanges = ({
  before,
  after,
  mayChange = [],
  mayRemove = [],
}: {
  before: EvaluatedUnit;
  after: EvaluatedUnit;
  mayChange?: readonly string[];
  mayRemove?: readonly string[];
}): string[] => {
  const all = ({ sources, processors = [], destinations, pipelines }: EvaluatedUnit) => [
    ...sources,
    ...processors,
    ...destinations,
    ...pipelines,
  ];
  const afterById = new Map(all(after).map((component) => [component.id, component]));
  return all(before).flatMap((component) => {
    const { id } = component;
    if (mayRemove.includes(id)) {
      return [];
    }
    const kept = afterById.get(id);
    if (!kept) {
      return [`removed ${id}, which was not asked for`];
    }
    return isEqual(kept, component) || mayChange.includes(id)
      ? []
      : [`changed ${id}, which was not asked for`];
  });
};
