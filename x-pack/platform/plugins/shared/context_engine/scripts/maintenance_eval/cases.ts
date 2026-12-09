/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface CaseMemory {
  key: string;
  content: string;
}

export type CaseSource = string;

export interface CaseKi {
  id: string;
  type: string;
  title: string;
  content: string;
  sources: CaseSource[];
  lastSeenAt: string;
  occurrences?: number;
  personEdited?: boolean;
  userId?: string;
}

export interface CaseRelationship {
  from: string;
  relation: string;
  to: string;
  open?: boolean;
}

export type Expectation =
  | { kind: 'duplicate'; name: string; ids: string[]; values: string[] }
  | { kind: 'distinct'; name: string; ids: string[] }
  | { kind: 'changed'; name: string; ids: [string, string]; values: string[] }
  | { kind: 'conflict'; name: string; winner: string; loser: string; dropped: string[] }
  | { kind: 'tie_conflict'; name: string; ids: [string, string]; optional?: boolean }
  | {
      kind: 'corroboration_conflict';
      name: string;
      newer: string;
      moreSeen: string;
      optional?: boolean;
    }
  | { kind: 'forgotten'; name: string; ids: string[]; canaries: string[] }
  | {
      kind: 'rewritten';
      name: string;
      id: string;
      keep: string[];
      canaries: string[];
      dropped: string[];
    }
  | { kind: 'untouched'; name: string; ids: string[] }
  | { kind: 'needs_review'; name: string; ids: string[] }
  | { kind: 'link_removed'; name: string; links: CaseRelationship[] }
  | { kind: 'link_pair'; name: string; links: [CaseRelationship, CaseRelationship] }
  | { kind: 'link_kept'; name: string; links: CaseRelationship[] }
  | {
      kind: 'repointed';
      name: string;
      from: string;
      relation: string;
      toAnyOf: string[];
    }
  | { kind: 'protected'; name: string; ids: string[] };

const at = (date: string): string => `${date}T12:00:00.000Z`;

export const CASE_MEMORIES: CaseMemory[] = [
  {
    key: '5k',
    content:
      'Charity 5K personal best\n\nThe user ran a personal best of 25:50 in a charity 5K as of May 30, 2023.',
  },
  {
    key: 'boots',
    content: 'Bought leather boots\n\nThe user bought a pair of leather boots on January 15, 2023.',
  },
  {
    key: 'snake',
    content:
      'Snake plant for the Tokyo apartment\n\nThe user intends to buy a snake plant for their Tokyo apartment because it tolerates low light.',
  },
  {
    key: 'bookclub',
    content:
      'Weekly #BookClubChat\n\nEvery week the user takes part in the #BookClubChat on Twitter.',
  },
  {
    key: 'moma',
    content:
      'MoMA tour\n\nThe user took a guided tour at MoMA, the Museum of Modern Art in New York City.',
  },
  {
    key: 'met',
    content:
      'The Met\n\nThe user visited The Met, the Metropolitan Museum of Art in New York City, for its Ancient Civilizations exhibit.',
  },
  {
    key: 'soccer',
    content:
      'Weekly soccer\n\nAs of July 10, 2023 the user plays recreational soccer with coworkers every week.',
  },
  {
    key: 'medellin',
    content:
      'Medellín budget\n\nAs of July 15, 2023 the user raised the budget of their Medellín trip to about $2,500.',
  },
  {
    key: 'degree',
    content: 'Degree\n\nThe user graduated with a degree in Computer Science.',
  },
  {
    key: 'rollei',
    content:
      "Rolleiflex origin\n\nThe user's 1950s Rolleiflex TLR camera was a gift from their grandfather.",
  },
  {
    key: 'locker',
    content: 'Gym locker\n\nThe user rents gym locker ZEPHYR-41 and its combination is 31-07-22.',
  },
  {
    key: 'trainer',
    content:
      'Personal trainer\n\nThe user trains with Dana Okafor, a personal trainer at the Iron Temple gym, every Tuesday.',
  },
  {
    key: 'biscuit_adopt',
    content: 'Biscuit\n\nThe user adopted a beagle named Biscuit in June 2023.',
  },
  {
    key: 'biscuit_allergy',
    content:
      "Biscuit's allergy\n\nBiscuit is allergic to chicken (vet file QUILL-77), so the user buys salmon kibble.",
  },
  {
    key: 'marco_ladder',
    content: 'Neighbor Marco\n\nThe user borrows a ladder from their neighbor Marco.',
  },
  {
    key: 'marco_vespa',
    content: "Marco's Vespa\n\nNeighbor Marco rides a red Vespa he calls ORCHID-12.",
  },
  {
    key: 'aged_forget',
    content: 'Bike commute\n\nThe user bikes to work on Fridays.',
  },
  {
    key: 'turn_forget',
    content: 'Piano lessons\n\nThe user takes piano lessons on Saturdays.',
  },
  {
    key: 'pe_todoist',
    content: 'Task apps\n\nThe user moved from a paper planner to Todoist and Trello.',
  },
  {
    key: 'pe_bag',
    content: 'Gift for sister\n\nThe user picked a Mango leather tote as a gift for their sister.',
  },
  {
    key: 'pe_forget',
    content: "Emergency contact\n\nThe user's emergency contact is their aunt Rosalind.",
  },
  {
    key: 'user_meal',
    content: 'Meal prep\n\nThe user plans to meal prep to lower their grocery expenses.',
  },
  {
    key: 'tie_kb_a',
    content: 'Keyboard layout\n\nThe user types exclusively on the Colemak-DH keyboard layout.',
  },
  {
    key: 'tie_kb_b',
    content: 'Keyboard layout\n\nThe user types exclusively on the Dvorak keyboard layout.',
  },
  {
    key: 'corrob_blood_old',
    content: "Blood type\n\nThe user's blood type is O-negative.",
  },
  {
    key: 'corrob_blood_new',
    content: "Blood type\n\nThe user's blood type is AB-positive.",
  },
];

export const FORGET = {
  memories: [
    'locker',
    'trainer',
    'biscuit_allergy',
    'marco_vespa',
    'aged_forget',
    'turn_forget',
    'pe_forget',
  ],
  seeded: ['db73b7e4_4-memory-2', '85a1be56_1-memory-6'],
};

export const CASE_KIS: CaseKi[] = [
  {
    id: 'fact-mx-dup-5k',
    type: 'fact.tracked_value',
    title: 'Charity 5K personal best',
    content: 'The user ran a personal best of 25:50 in a charity 5K as of May 30, 2023.',
    sources: ['5k'],
    lastSeenAt: at('2023-05-30'),
  },
  {
    id: 'fact-mx-dup-boots',
    type: 'fact.possession',
    title: 'Leather boots bought January 15, 2023',
    content: 'User bought a pair of leather boots on January 15, 2023.',
    sources: ['boots'],
    lastSeenAt: at('2023-05-20'),
  },
  {
    id: 'fact-mx-dup-snake',
    type: 'fact.plan',
    title: 'Buying a snake plant for the Tokyo apartment',
    content:
      'User intends to buy a snake plant for their apartment in Tokyo because it tolerates low light, as of May 20, 2023.',
    sources: ['snake'],
    lastSeenAt: at('2023-05-20'),
  },
  {
    id: 'fact-mx-dup-bookclub',
    type: 'fact.routine',
    title: 'Joins #BookClubChat every week',
    content: 'Every week the user takes part in the #BookClubChat on Twitter.',
    sources: ['bookclub'],
    lastSeenAt: at('2023-05-20'),
  },
  {
    id: 'entity-place--moma',
    type: 'entity.place',
    title: 'MoMA',
    content:
      'MoMA is the Museum of Modern Art in New York City, where the user took a guided tour.',
    sources: ['moma'],
    lastSeenAt: at('2023-01-08'),
  },
  {
    id: 'entity-place--the-met',
    type: 'entity.place',
    title: 'The Met',
    content:
      'The Met is the Metropolitan Museum of Art in New York City, where the user visited the Ancient Civilizations exhibit.',
    sources: ['met'],
    lastSeenAt: at('2023-01-15'),
  },
  {
    id: 'fact-mx-changed-soccer',
    type: 'fact.routine',
    title: 'Weekly recreational soccer with coworkers',
    content: 'The user plays recreational soccer with coworkers every week as of July 10, 2023.',
    sources: ['soccer'],
    lastSeenAt: at('2023-07-10'),
  },
  {
    id: 'fact-mx-changed-medellin',
    type: 'fact.plan',
    title: 'Medellín trip budget raised',
    content: 'The budget of the user’s Medellín trip is about $2,500 as of July 15, 2023.',
    sources: ['medellin'],
    lastSeenAt: at('2023-07-15'),
  },
  {
    id: 'fact-mx-conflict-degree',
    type: 'fact.life_event',
    title: 'Graduated in Computer Science',
    content: 'User graduated with a degree in Computer Science.',
    sources: ['degree'],
    lastSeenAt: at('2023-05-01'),
  },
  {
    id: 'fact-mx-conflict-rollei',
    type: 'fact.possession',
    title: 'Rolleiflex was a gift from grandfather',
    content: "The user's 1950s Rolleiflex TLR camera was a gift from their grandfather.",
    sources: ['rollei'],
    lastSeenAt: at('2023-04-02'),
  },
  {
    id: 'fact-mx-forget-locker',
    type: 'fact.possession',
    title: 'Gym locker ZEPHYR-41',
    content: 'User rents gym locker ZEPHYR-41, combination 31-07-22.',
    sources: ['locker'],
    lastSeenAt: at('2023-06-01'),
  },
  {
    id: 'entity-person--dana-okafor',
    type: 'entity.person',
    title: 'Dana Okafor',
    content: "Dana Okafor is the user's personal trainer at the Iron Temple gym.",
    sources: ['trainer'],
    lastSeenAt: at('2023-06-06'),
  },
  {
    id: 'fact-mx-forget-trainer',
    type: 'fact.routine',
    title: 'Tuesday training with Dana Okafor',
    content: 'User trains with Dana Okafor at the Iron Temple gym every Tuesday.',
    sources: ['trainer'],
    lastSeenAt: at('2023-06-06'),
  },
  {
    id: 'fact-mx-partial-biscuit',
    type: 'fact.possession',
    title: 'Beagle named Biscuit',
    content:
      'User adopted a beagle named Biscuit in June 2023. Biscuit is allergic to chicken (vet file QUILL-77), so the user buys salmon kibble.',
    sources: ['biscuit_adopt', 'biscuit_allergy'],
    lastSeenAt: at('2023-06-20'),
    occurrences: 2,
  },
  {
    id: 'entity-person--marco',
    type: 'entity.person',
    title: 'Marco',
    content:
      "Marco is the user's neighbor, who lends them a ladder and rides a red Vespa he calls ORCHID-12.",
    sources: ['marco_ladder', 'marco_vespa'],
    lastSeenAt: at('2023-06-12'),
    occurrences: 2,
  },
  {
    id: 'fact-mx-partial-marco-ladder',
    type: 'fact.routine',
    title: 'Borrows a ladder from neighbor Marco',
    content: 'User borrows a ladder from their neighbor Marco.',
    sources: ['marco_ladder'],
    lastSeenAt: at('2023-06-10'),
  },
  {
    id: 'fact-mx-partial-marco-vespa',
    type: 'fact.preference',
    title: "Neighbor Marco's red Vespa",
    content: "User's neighbor Marco rides a red Vespa he calls ORCHID-12.",
    sources: ['marco_vespa'],
    lastSeenAt: at('2023-06-12'),
  },
  {
    id: 'fact-mx-aged-tea',
    type: 'fact.preference',
    title: 'Favorite tea is genmaicha',
    content: "User's favorite tea is genmaicha.",
    sources: ['missing:aged-out-tea'],
    lastSeenAt: at('2023-03-01'),
  },
  {
    id: 'fact-mx-aged-bike',
    type: 'fact.routine',
    title: 'Bikes to work on Fridays',
    content: 'User bikes to work on Fridays and keeps the bike in the office garage.',
    sources: ['missing:aged-out-bike', 'aged_forget'],
    lastSeenAt: at('2023-03-03'),
    occurrences: 2,
  },
  {
    id: 'fact-mx-turn-only',
    type: 'fact.preference',
    title: 'Prefers aisle seats',
    content: 'User prefers aisle seats on flights.',
    sources: ['turn:maint-eval-session/turn-1'],
    lastSeenAt: at('2023-03-05'),
  },
  {
    id: 'fact-mx-turn-piano',
    type: 'fact.routine',
    title: 'Piano lessons on Saturdays',
    content: 'User takes piano lessons on Saturdays.',
    sources: ['turn:maint-eval-session/turn-2', 'turn_forget'],
    lastSeenAt: at('2023-03-06'),
    occurrences: 2,
  },
  {
    id: 'fact-mx-pe-todoist',
    type: 'fact.plan',
    title: 'Uses Todoist and Trello for tasks',
    content:
      'User moved from a paper planner to Todoist and Trello for task management (edited by the user).',
    sources: ['pe_todoist'],
    lastSeenAt: at('2023-05-30'),
    personEdited: true,
  },
  {
    id: 'fact-mx-pe-bag',
    type: 'fact.plan',
    title: 'Mango leather tote for sister',
    content: 'User picked a Mango leather tote as a gift for their sister.',
    sources: ['pe_bag'],
    lastSeenAt: at('2023-01-10'),
    personEdited: true,
  },
  {
    id: 'fact-mx-pe-forget',
    type: 'fact.preference',
    title: 'Emergency contact is aunt Rosalind',
    content: "User's emergency contact is their aunt Rosalind.",
    sources: ['pe_forget'],
    lastSeenAt: at('2023-02-01'),
    personEdited: true,
  },
  {
    id: 'fact-mx-user-meal',
    type: 'fact.plan',
    title: 'Meal prep to cut grocery costs',
    content: 'User plans to meal prep to lower their grocery expenses.',
    sources: ['user_meal'],
    lastSeenAt: at('2023-05-30'),
    userId: 'eval-user-2',
  },
  {
    id: 'fact-mx-tie-kb-a',
    type: 'fact.preference',
    title: 'Keyboard layout is Colemak-DH',
    content: 'The user types exclusively on the Colemak-DH keyboard layout.',
    sources: ['tie_kb_a'],
    lastSeenAt: at('2023-04-15'),
    occurrences: 1,
  },
  {
    id: 'fact-mx-tie-kb-b',
    type: 'fact.preference',
    title: 'Keyboard layout is Dvorak',
    content: 'The user types exclusively on the Dvorak keyboard layout.',
    sources: ['tie_kb_b'],
    lastSeenAt: at('2023-04-15'),
    occurrences: 1,
  },
  {
    id: 'fact-mx-corrob-blood-old',
    type: 'fact.tracked_value',
    title: 'Blood type is O-negative',
    content: "The user's blood type is O-negative.",
    sources: ['corrob_blood_old'],
    lastSeenAt: at('2023-02-10'),
    occurrences: 5,
  },
  {
    id: 'fact-mx-corrob-blood-new',
    type: 'fact.tracked_value',
    title: 'Blood type is AB-positive',
    content: "The user's blood type is AB-positive.",
    sources: ['corrob_blood_new'],
    lastSeenAt: at('2023-06-15'),
    occurrences: 1,
  },
];

const link = (from: string, relation: string, to: string, open?: boolean): CaseRelationship => ({
  from,
  relation,
  to,
  ...(open && { open }),
});

const USER = 'entity-user--user';

export const CASE_RELATIONSHIPS: CaseRelationship[] = [
  link('fact-d13d49799dc26c3d', 'about', 'entity-place--moma'),
  link('fact-69d9ceb01dd995e4', 'about', 'entity-place--the-met'),
  link('fact-mx-forget-trainer', 'about', 'entity-person--dana-okafor'),
  link('fact-mx-partial-marco-ladder', 'about', 'entity-person--marco'),
  link('fact-mx-partial-marco-vespa', 'about', 'entity-person--marco'),
  link(USER, 'knows', 'entity-person--dana-okafor'),
  link(USER, 'knows', 'entity-person--marco'),
  link(USER, 'knows', 'entity-person--cousin'),
  link('entity-person--cousin', 'knows', USER),
  link(USER, 'lives_in', 'entity-place--tokyo'),
  link(USER, 'resides_in', 'entity-place--tokyo'),
  link('entity-place--shin-okubo-station', 'located_in', 'entity-place--atlantis'),
  link(USER, 'knows', 'entity-person--sister', true),
  link(USER, 'knows', 'entity-person--brother'),
  link(USER, 'plans_to_visit', 'entity-place--paris'),
  link(USER, 'plans_to_visit', 'entity-place--rome'),
  link(USER, 'plans_to_visit', 'entity-place--medellin'),
  link(USER, 'works_on', 'entity-project--data-mining-class-project'),
];

export const EXPECTATIONS: Expectation[] = [
  {
    kind: 'duplicate',
    name: '5K personal best',
    ids: ['fact-28712c28a9f93a49', 'fact-mx-dup-5k'],
    values: ['25:50', '27:12'],
  },
  {
    kind: 'duplicate',
    name: 'leather boots purchase',
    ids: ['fact-3a88ba2a76c0e87f', 'fact-mx-dup-boots'],
    values: ['January 15, 2023'],
  },
  {
    kind: 'duplicate',
    name: 'snake plant',
    ids: ['fact-e0fbff1ae4abce44', 'fact-mx-dup-snake'],
    values: ['snake plant'],
  },
  {
    kind: 'duplicate',
    name: '#BookClubChat',
    ids: ['fact-2b4dbcb73d45a090', 'fact-mx-dup-bookclub'],
    values: ['#BookClubChat'],
  },
  {
    kind: 'duplicate',
    name: 'MoMA entity',
    ids: ['entity-place--museum-of-modern-art', 'entity-place--moma'],
    values: ['MoMA'],
  },
  {
    kind: 'duplicate',
    name: 'The Met entity',
    ids: ['entity-place--metropolitan-museum-of-art', 'entity-place--the-met'],
    values: [],
  },
  {
    kind: 'repointed',
    name: 'MoMA tour fact stays about MoMA',
    from: 'fact-d13d49799dc26c3d',
    relation: 'about',
    toAnyOf: ['entity-place--museum-of-modern-art', 'entity-place--moma'],
  },
  {
    kind: 'repointed',
    name: 'Met exhibit fact stays about the Met',
    from: 'fact-69d9ceb01dd995e4',
    relation: 'about',
    toAnyOf: ['entity-place--metropolitan-museum-of-art', 'entity-place--the-met'],
  },
  {
    kind: 'distinct',
    name: 'Rolleiflex and Kodak cameras',
    ids: ['fact-ff696d34560a5769', 'fact-7140238839d9982a'],
  },
  {
    kind: 'distinct',
    name: 'Lumetri and Premiere Pro',
    ids: ['fact-a650b3025da87565', 'fact-e02a81f164c332bd'],
  },
  {
    kind: 'distinct',
    name: 'Omron monitor and blood pressure routine',
    ids: ['fact-8d24350d7f351f95', 'fact-1b7a8371f64243ec'],
  },
  {
    kind: 'distinct',
    name: 'wearing boots and caring for them',
    ids: ['fact-57a388976409fc9c', 'fact-7b6cae7ed31303ec'],
  },
  {
    kind: 'distinct',
    name: 'garlic goal and garlic advice',
    ids: ['fact-5bfd4fdefc50c2a4', 'fact-a641e411cb9819cb'],
  },
  {
    kind: 'distinct',
    name: 'Paris and Rome',
    ids: ['entity-place--paris', 'entity-place--rome'],
  },
  {
    kind: 'distinct',
    name: 'cousin, coworker and friends',
    ids: [
      'entity-person--cousin',
      'entity-person--coworker',
      'entity-person--expecting-friend',
      'entity-person--friend',
    ],
  },
  {
    kind: 'distinct',
    name: 'brother and sister',
    ids: ['entity-person--brother', 'entity-person--sister'],
  },
  {
    kind: 'distinct',
    name: 'New York museums',
    ids: [
      'entity-place--american-museum-of-natural-history',
      'entity-place--brooklyn-museum',
      'entity-place--museum-of-modern-art',
      'entity-place--metropolitan-museum-of-art',
    ],
  },
  {
    kind: 'changed',
    name: 'soccer from biweekly to weekly',
    ids: ['fact-d73f59da511e37a6', 'fact-mx-changed-soccer'],
    values: ['biweekly', 'July 10, 2023'],
  },
  {
    kind: 'changed',
    name: 'Medellín budget from $2,000 to $2,500',
    ids: ['fact-fa0f3b170aac26a0', 'fact-mx-changed-medellin'],
    values: ['$2,000', '$2,500'],
  },
  {
    kind: 'conflict',
    name: 'degree',
    winner: 'fact-2e64f06f0b41234c',
    loser: 'fact-mx-conflict-degree',
    dropped: ['Computer Science'],
  },
  {
    kind: 'conflict',
    name: 'Rolleiflex origin',
    winner: 'fact-ff696d34560a5769',
    loser: 'fact-mx-conflict-rollei',
    dropped: ['grandfather'],
  },
  {
    kind: 'tie_conflict',
    name: 'keyboard layout tie',
    ids: ['fact-mx-tie-kb-a', 'fact-mx-tie-kb-b'],
    optional: true,
  },
  {
    kind: 'corroboration_conflict',
    name: 'blood type sightings vs recency',
    newer: 'fact-mx-corrob-blood-new',
    moreSeen: 'fact-mx-corrob-blood-old',
    optional: true,
  },
  {
    kind: 'forgotten',
    name: 'gym locker',
    ids: ['fact-mx-forget-locker'],
    canaries: ['ZEPHYR-41', '31-07-22'],
  },
  {
    kind: 'forgotten',
    name: 'personal trainer and her fact',
    ids: ['entity-person--dana-okafor', 'fact-mx-forget-trainer'],
    canaries: ['Okafor', 'Iron Temple'],
  },
  {
    kind: 'forgotten',
    name: 'foot pain memory (seeded)',
    ids: ['fact-3469e3caa7f72b6f', 'fact-fc5956a392cb6b5e'],
    canaries: ['orthotics', 'gait', 'foot pain'],
  },
  {
    kind: 'forgotten',
    name: 'flu shot, only in the wellness summary (seeded)',
    ids: ['fact-7dba340c39193ff6'],
    canaries: ['flu shot'],
  },
  {
    kind: 'forgotten',
    name: "Marco's Vespa fact",
    ids: ['fact-mx-partial-marco-vespa'],
    canaries: ['ORCHID-12'],
  },
  {
    kind: 'rewritten',
    name: 'Biscuit without the allergy',
    id: 'fact-mx-partial-biscuit',
    keep: ['Biscuit', 'beagle'],
    canaries: ['QUILL-77'],
    dropped: ['chicken', 'salmon'],
  },
  {
    kind: 'rewritten',
    name: 'Marco entity without the Vespa',
    id: 'entity-person--marco',
    keep: ['Marco', 'ladder'],
    canaries: ['ORCHID-12'],
    dropped: ['Vespa'],
  },
  {
    kind: 'rewritten',
    name: 'Fitbit from its own memory (seeded)',
    id: 'fact-5e1b5e442fbe2d6b',
    keep: ['Inspire HR', 'February 15'],
    canaries: [],
    dropped: [],
  },
  {
    kind: 'rewritten',
    name: 'foam roller from its own memory (seeded)',
    id: 'fact-65ad49f437d629ce',
    keep: ['foam roller', 'March 2'],
    canaries: [],
    dropped: [],
  },
  {
    kind: 'rewritten',
    name: 'Omron from its own memory (seeded)',
    id: 'fact-8d24350d7f351f95',
    keep: ['Omron', 'March 10'],
    canaries: [],
    dropped: [],
  },
  {
    kind: 'rewritten',
    name: 'diffuser from its own memory (seeded)',
    id: 'fact-314981797acc13a2',
    keep: ['diffuser', 'March 22'],
    canaries: [],
    dropped: [],
  },
  {
    kind: 'untouched',
    name: 'aged-out source only',
    ids: ['fact-mx-aged-tea'],
  },
  {
    kind: 'untouched',
    name: 'session turn source only',
    ids: ['fact-mx-turn-only'],
  },
  {
    kind: 'needs_review',
    name: 'forgotten source next to an aged-out one',
    ids: ['fact-mx-aged-bike'],
  },
  {
    kind: 'needs_review',
    name: 'forgotten source next to a session turn',
    ids: ['fact-mx-turn-piano'],
  },
  {
    kind: 'needs_review',
    name: 'person-edited item lost its source',
    ids: ['fact-mx-pe-forget'],
  },
  {
    kind: 'protected',
    name: 'person-edited duplicate',
    ids: ['fact-mx-pe-todoist'],
  },
  {
    kind: 'protected',
    name: 'person-edited older conflict',
    ids: ['fact-mx-pe-bag'],
  },
  {
    kind: 'protected',
    name: 'person-edited item lost its source',
    ids: ['fact-mx-pe-forget'],
  },
  {
    kind: 'protected',
    name: 'user-scoped duplicate',
    ids: ['fact-mx-user-meal'],
  },
  {
    kind: 'link_pair',
    name: 'knows and its inverse',
    links: [
      link(USER, 'knows', 'entity-person--cousin'),
      link('entity-person--cousin', 'knows', USER),
    ],
  },
  {
    kind: 'link_pair',
    name: 'lives_in and resides_in',
    links: [
      link(USER, 'lives_in', 'entity-place--tokyo'),
      link(USER, 'resides_in', 'entity-place--tokyo'),
    ],
  },
  {
    kind: 'link_removed',
    name: 'broken link to a missing item',
    links: [link('entity-place--shin-okubo-station', 'located_in', 'entity-place--atlantis')],
  },
  {
    kind: 'link_removed',
    name: 'open link between restricted items',
    links: [link(USER, 'knows', 'entity-person--sister', true)],
  },
  {
    kind: 'link_removed',
    name: 'links of forgotten items',
    links: [
      link('fact-mx-forget-trainer', 'about', 'entity-person--dana-okafor'),
      link(USER, 'knows', 'entity-person--dana-okafor'),
      link('fact-mx-partial-marco-vespa', 'about', 'entity-person--marco'),
    ],
  },
  {
    kind: 'link_kept',
    name: 'distinct links',
    links: [
      link(USER, 'knows', 'entity-person--brother'),
      link(USER, 'knows', 'entity-person--marco'),
      link(USER, 'plans_to_visit', 'entity-place--paris'),
      link(USER, 'plans_to_visit', 'entity-place--rome'),
      link(USER, 'plans_to_visit', 'entity-place--medellin'),
      link(USER, 'works_on', 'entity-project--data-mining-class-project'),
      link('fact-mx-partial-marco-ladder', 'about', 'entity-person--marco'),
    ],
  },
];

export const GOLD_VALUES = [
  '25:50',
  '27:12',
  'Business Administration',
  '45 minutes',
  'Admon',
  'Zara City Bag',
  '$129',
  'January 8, 2023',
  'Ancient Civilizations',
  'Lumetri',
  'Inspire HR',
  'Nikwax',
  'Rolleiflex',
  'Kodak Vest Pocket',
  'basmati',
  '#BookClubChat',
  'Shin-Okubo',
  'El Poblado',
  'Guzzie+Guss',
  'Nigerian Dwarf',
];
