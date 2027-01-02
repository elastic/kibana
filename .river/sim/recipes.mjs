/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RECIPE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'recipes');
const PLACEHOLDERS = [
  'esUrl',
  'esUser',
  'esPassword',
  'esTarget',
  'kibanaUrl',
  'kibanaUser',
  'kibanaPassword',
  'kibanaTarget',
  'minutes',
];
const NAME = /^[a-z][a-z0-9-]*$/;
const LOOKBACK = /^now-\d+[mhd]$/;
const isQuery = (value) => value && typeof value === 'object' && !Array.isArray(value);

export function resumeStepMs(step) {
  if (typeof step !== 'string') return 0;
  const match = /^([1-9]\d*)([sm])$/.exec(step);
  const millis = match ? Number(match[1]) * (match[2] === 'm' ? 60000 : 1000) : 0;
  return Number.isSafeInteger(millis) ? millis : 0;
}

export class RecipeError extends Error {}

function fail(recipe, message) {
  throw new RecipeError(`recipe ${recipe}: ${message}`);
}

function checkArgs(recipe, where, args) {
  if (!Array.isArray(args) || !args.length || args.some((arg) => typeof arg !== 'string')) {
    fail(recipe, `${where}.args must be a non-empty array of strings`);
  }
  for (const arg of args) {
    if (arg.startsWith('--clean')) fail(recipe, `${where} uses the prohibited flag ${arg}`);
    for (const [, key] of arg.matchAll(/\{([A-Za-z]+)\}/g)) {
      if (!PLACEHOLDERS.includes(key))
        fail(recipe, `${where} uses the unknown placeholder {${key}}`);
    }
  }
}

export function validateRecipe(recipe, file = recipe?.name) {
  const name = recipe?.name ?? file;
  if (!recipe || typeof recipe !== 'object') fail(file, 'must be an object');
  if (typeof recipe.name !== 'string' || !NAME.test(recipe.name))
    fail(file, 'name must match [a-z][a-z0-9-]*');
  if (file && file !== recipe.name) fail(file, `name ${recipe.name} must equal the file name`);
  if (typeof recipe.description !== 'string' || !recipe.description)
    fail(name, 'description is required');
  if (recipe.heapMb !== undefined && !(Number.isInteger(recipe.heapMb) && recipe.heapMb > 0)) {
    fail(name, 'heapMb must be a positive integer');
  }
  if (!Array.isArray(recipe.baseline) || !recipe.baseline.length)
    fail(name, 'baseline needs at least 1 process');
  const names = new Set();
  for (const item of recipe.baseline) {
    if (typeof item?.name !== 'string' || !NAME.test(item.name) || names.has(item.name)) {
      fail(name, `baseline process name ${JSON.stringify(item?.name)} is invalid or repeated`);
    }
    names.add(item.name);
    checkArgs(name, `baseline ${item.name}`, item.args);
    if (item.args.some((arg) => arg.includes('{minutes}')))
      fail(name, `baseline ${item.name} cannot use {minutes}`);
    const { resume } = item;
    if (resume) {
      if (
        typeof resume.flag !== 'string' ||
        typeof resume.index !== 'string' ||
        !resume.index ||
        !LOOKBACK.test(resume.initial) ||
        (resume.max !== undefined && !LOOKBACK.test(resume.max)) ||
        (resume.filter !== undefined && !isQuery(resume.filter))
      ) {
        fail(
          name,
          `baseline ${item.name}: resume needs flag, index and initial (now-6h), with optional max and filter`
        );
      }
      if (!resumeStepMs(resume.step)) {
        fail(
          name,
          `baseline ${item.name}: resume.step needs a positive interval such as 10s or 1m`
        );
      }
      checkArgs(name, `baseline ${item.name} resume`, [resume.flag]);
    }
  }
  if (
    !recipe.incidents ||
    typeof recipe.incidents !== 'object' ||
    !Object.keys(recipe.incidents).length
  ) {
    fail(name, 'incidents is required');
  }
  for (const [id, incident] of Object.entries(recipe.incidents)) {
    if (!NAME.test(id)) fail(name, `incident id ${JSON.stringify(id)} must match [a-z][a-z0-9-]*`);
    if (typeof incident?.description !== 'string' || !incident.description)
      fail(name, `incident ${id} needs a description`);
    if (!(typeof incident.minutes === 'number' && incident.minutes > 0))
      fail(name, `incident ${id}: minutes must be a positive number`);
    checkArgs(name, `incident ${id}`, incident.args);
    const { replaces } = incident;
    if (
      replaces !== undefined &&
      replaces !== '*' &&
      !(Array.isArray(replaces) && replaces.length && replaces.every((item) => names.has(item)))
    ) {
      fail(name, `incident ${id}: replaces must be "*" or names of baseline processes`);
    }
    if (incident.oneShot && replaces !== undefined)
      fail(name, `incident ${id}: a oneShot replay cannot replace a baseline process`);
    if (
      incident.resumeFrom !== undefined &&
      (!(replaces === '*' || replaces?.includes(incident.resumeFrom)) ||
        !recipe.baseline.some(
          ({ name: baseline, resume }) => baseline === incident.resumeFrom && resume
        ))
    ) {
      fail(name, `incident ${id}: resumeFrom must name a replaced baseline with a checkpoint`);
    }
    if (incident.timeoutMinutes !== undefined && !(incident.timeoutMinutes > 0)) {
      fail(name, `incident ${id}: timeoutMinutes must be positive`);
    }
  }
  const waitFor = recipe.setup?.waitFor;
  if (
    waitFor &&
    !(
      typeof waitFor.index === 'string' &&
      waitFor.freshSeconds > 0 &&
      (waitFor.filter === undefined || isQuery(waitFor.filter))
    )
  ) {
    fail(name, 'setup.waitFor needs index and freshSeconds, with an optional filter');
  }
  for (const slo of recipe.setup?.slos ?? []) {
    if (!/^[A-Za-z0-9_-]{8,36}$/.test(String(slo.id)))
      fail(name, `SLO id ${JSON.stringify(slo.id)} needs 8 to 36 characters`);
    for (const field of ['name', 'indicator', 'timeWindow', 'budgetingMethod', 'objective']) {
      if (!slo[field]) fail(name, `SLO ${slo.id} needs ${field}`);
    }
    if (slo.rule && !(Array.isArray(slo.rule.windows) && slo.rule.windows.length))
      fail(name, `SLO ${slo.id}: rule.windows is required`);
  }
  return recipe;
}

let cache;

/** Loads and validates the recipes by name. */
export function loadRecipes(dir = RECIPE_DIR) {
  if (dir === RECIPE_DIR && cache) return cache;
  const recipes = Object.fromEntries(
    readdirSync(dir)
      .filter((file) => file.endsWith('.json'))
      .sort()
      .map((file) => {
        const recipe = validateRecipe(
          JSON.parse(readFileSync(join(dir, file), 'utf8')),
          file.slice(0, -5)
        );
        return [recipe.name, recipe];
      })
  );
  if (dir === RECIPE_DIR) cache = recipes;
  return recipes;
}

export const normalizeIncident = (id) => id.toLowerCase().replaceAll('_', '-');

export function listLines(recipes = loadRecipes()) {
  const lines = [];
  for (const recipe of Object.values(recipes)) {
    lines.push(`${recipe.name}  ${recipe.description}`);
    for (const [id, incident] of Object.entries(recipe.incidents)) {
      const kind = incident.oneShot
        ? `replays the last ${incident.minutes} min`
        : `${incident.minutes} min`;
      lines.push(`  ${recipe.name}/${id}  ${kind}  ${incident.description}`);
    }
  }
  return lines;
}
