/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const LANES = ['benign', 'middle', 'attack'] as const;
export type Lane = (typeof LANES)[number];

const BENIGN_MAX_ATTACK_PROBABILITY = 0.05;
const BENIGN_MAX_ATTACK_PROBABILITY_IN_BATCH = 0.02;
const BENIGN_MIN_CONFIDENCE = 0.9;
const ATTACK_MIN_PROBABILITY = 0.98;

export const nonBenignProbabilityOf = (
  attackProbability: number,
  probabilities?: Record<string, number>
): number =>
  probabilities && Object.keys(probabilities).length > 1
    ? Object.entries(probabilities)
        .filter(([answer]) => answer !== 'false_positive')
        .reduce((sum, [, value]) => sum + value, 0)
    : attackProbability;

export const laneOf = (
  attackProbability: number,
  confidence: number,
  batchSize: number,
  nonBenignProbability: number = attackProbability
): Lane => {
  const benignBound =
    batchSize > 1 ? BENIGN_MAX_ATTACK_PROBABILITY_IN_BATCH : BENIGN_MAX_ATTACK_PROBABILITY;
  if (attackProbability >= ATTACK_MIN_PROBABILITY) return 'attack';
  if (nonBenignProbability <= benignBound && confidence >= BENIGN_MIN_CONFIDENCE) return 'benign';
  return 'middle';
};
