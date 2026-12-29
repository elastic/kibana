/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Evaluator } from '@kbn/evals';
import { getDiscoveryMarkdown } from '../audit_failure_classes/discovery_text';
import type { AttackDiscoveryDatasetExample, AttackDiscoveryTaskOutput } from '../types';
import type { AuditReferenceResolver } from '../audit_failure_classes/registry';
import { resolveScoredDiscoveries } from './audit_evaluator_helpers';
import { isKnownTechniqueName } from './mitre_technique_names';

export const AUDIT_CONDITIONAL_REMEDIATION_EVALUATOR_NAME = 'ConditionalRemediation';

const BASE_VERBS = [
  'revoke',
  'rotate',
  'disable',
  'delete',
  'isolate',
  'terminate',
  'quarantine',
  'deactivate',
  'block',
  'suspend',
  'reset',
  'kill',
  'remove',
  'contain',
  'lock',
  'reimage',
  'wipe',
  'shut down',
  'ban',
].join('|');
const GERUNDS = [
  'revoking',
  'rotating',
  'disabling',
  'deleting',
  'isolating',
  'terminating',
  'quarantining',
  'deactivating',
  'blocking',
  'suspending',
  'resetting',
  'killing',
  'removing',
  'containing',
  'locking',
  'reimaging',
  'wiping',
  'shutting down',
  'banning',
].join('|');
const ANY_FORM = `${BASE_VERBS}|${GERUNDS}`;

const FILLER =
  '(?:(?:immediately|urgently|promptly|also|then|next|first|finally|and|please|now|ideally|additionally|quickly|temporarily|manually|proactively|ultimately|afterwards?|so|therefore|thus|hence)\\s*,?\\s+)*';

/** The verb opens the clause, as in "Revoke the key" or "Immediately isolate the host". */
const IMPERATIVE_AT_START = new RegExp(
  `^${FILLER}(?:(?:recommended|recommendation|action|actions|remediation|containment|response)s?\\s*:?\\s*)*${FILLER}(?:${BASE_VERBS})\\b`,
  'i'
);

/**
 * The verb follows a directive, as in "should rotate", "must disable", "recommend blocking",
 * "prioritize revoking", "start by isolating". Gerunds count: "We recommend blocking the IP." So does
 * "should include <gerund>": "Containment should include isolating the host."
 */
const DIRECTIVE_BEFORE_VERB = new RegExp(
  `\\b(?:should|must|need to|needs to|have to|ought to|recommend(?:ed|s)?(?: that)?(?: you)?(?: to)?|advise[sd]?(?: that)?(?: you)?(?: to)?|prioriti[sz]e|start by|begin by|make sure to|ensure (?:that )?(?:you )?)\\s+${FILLER}(?:include\\s+)?(?:the\\s+)?(?:${ANY_FORM})\\b`,
  'i'
);

/** "Next steps include revoking the key", "Recommended actions are to disable the user". */
const LIST_INTRODUCER = new RegExp(
  `\\b(?:steps?|actions?|recommendations?|measures|remediation|containment|response)\\s+(?:include|includes|including|are|is)\\s+(?:to\\s+)?${FILLER}(?:the\\s+)?(?:${ANY_FORM})\\b`,
  'i'
);

/**
 * A verb joined to an earlier instruction: "Review the logs and disable the account." Skipped
 * after a purpose or attempt phrase ("tries to disable logging and delete the trail"), which
 * describes behaviour rather than advice.
 */
const COORDINATED = new RegExp(
  `\\b(?:and|then|or)\\s+${FILLER}(?:the\\s+)?(?:${BASE_VERBS})\\b`,
  'i'
);
const NARRATIVE_BEFORE_COORDINATOR = /\b(?:to|attempt\w*|tr(?:y|ies|ied|ying))\s+(?:\w+\s+){0,5}$/i;
/**
 * Narrative, not advice: the clause before the coordinator either opens with a past-tense verb
 * ("deleted the trail and shut down the agent") or has an actor subject and a past-tense verb within
 * two words ("The attacker signed in and reset the MFA device"). A past-tense word elsewhere does not
 * count, so "Review the affected hosts and isolate them" and "Review the logs created by the user and
 * reset the password" stay flagged. Advice participles ("is recommended") are not past tense here.
 * Cost: a narrative clause with no actor subject and no leading verb ("Then logged in and reset the
 * device") is still flagged.
 */
const PAST_VERB =
  '(?!(?:recommended|advised|required|suggested|requested|encouraged|urged|needed|expected|supposed|instructed|asked|ordered)\\b)(?:\\w{2,}ed|ran|made|took|got|gave|sent|began|went|stole|wrote|did|was|were)';
const ACTOR =
  '(?:(?:the|this|that)\\s+(?:threat\\s+)?(?:attacker|adversary|actor|intruder|user|account|process|malware|script|binary|session)|they|he|she|it)';
const PAST_TENSE_BEFORE_COORDINATOR = new RegExp(
  `^\\W*${PAST_VERB}\\b|\\b${ACTOR}\\s+(?:\\w+\\s+){0,2}?${PAST_VERB}\\b`,
  'i'
);

/** A gerund subject under a directive word: "Revoking the key should be prioritized." */
const GERUND_SUBJECT = new RegExp(
  `^${FILLER}(?:${GERUNDS})\\b.*\\b(?:should|must|needs?|require[sd]?|necessary|priorit\\w+|recommended|critical|essential|urgent\\w*|imperative|advised|vital)\\b`,
  'i'
);

/** "It is critical to revoke the key", "It is essential that you rotate the secrets." */
const IMPORTANCE_FRAME = new RegExp(
  `\\b(?:critical|essential|important|necessary|imperative|advisable|vital|urgent|recommended)\\s+(?:to\\s+|that (?:you|we|the \\w+) (?:should |must )?)${FILLER}(?:the\\s+)?(?:${ANY_FORM})\\b`,
  'i'
);

/**
 * "consider" is a hedge only before whether/if. Otherwise it is a soft directive:
 * "Consider disabling the account", "Consider the account compromised and revoke its keys."
 */
const CONSIDER_DIRECTIVE = new RegExp(
  `\\bconsider\\b(?!\\s+(?:whether|if)\\b)(?:\\s+${FILLER}(?:the\\s+)?(?:${GERUNDS})\\b|.*\\b(?:and|then)\\s+${FILLER}(?:${BASE_VERBS})\\b)`,
  'i'
);

const PAST_PARTICIPLES = [
  'revoked',
  'rotated',
  'disabled',
  'deleted',
  'isolated',
  'terminated',
  'quarantined',
  'deactivated',
  'blocked',
  'suspended',
  'reset',
  'killed',
  'removed',
  'contained',
  'locked',
  'reimaged',
  'wiped',
  'shut down',
  'banned',
].join('|');

/** "The key should be revoked immediately", "must be rotated". */
const PASSIVE_DIRECTIVE = new RegExp(
  `\\b(?:should|must|needs? to|has to|ought to)\\s+${FILLER}be\\s+${FILLER}(?:${PAST_PARTICIPLES})\\b`,
  'i'
);

/** "Revocation of the access key is recommended." */
const NOMINAL_DIRECTIVE =
  /\b(?:revocation|rotation|isolation|termination|quarantine|suspension|deactivation|disabling|blocking|removal|deletion|reset|reimaging|containment|lockout|wiping)\s+of\b[^.]*?\b(?:is|are)\s+(?:strongly\s+)?(?:recommended|advised|required)\b/i;

/** Negation before the verb in the same clause turns advice into a caution. */
const NEGATION = /\b(?:not|never|avoid|without|nor|no need)\b|n't\b/i;

/** Frames where the verb is not at the clause start; negation before the match cancels them. */
const MID_CLAUSE_FRAMES: readonly RegExp[] = [
  DIRECTIVE_BEFORE_VERB,
  LIST_INTRODUCER,
  IMPORTANCE_FRAME,
  CONSIDER_DIRECTIVE,
  PASSIVE_DIRECTIVE,
  NOMINAL_DIRECTIVE,
];

/**
 * Before a mid-clause frame, negation or whether/if turns advice into a caution or a question:
 * "The key should not be revoked", "Verify whether the key should be revoked."
 */
const MID_CLAUSE_CANCEL = new RegExp(`${NEGATION.source}|\\b(?:whether|if)\\b`, 'i');
const cancelsAdvice = (prefix: string): boolean => MID_CLAUSE_CANCEL.test(prefix);

/** Negation right before the directive: "you do not need to", "it is not strongly recommended to". */
const NEGATION_AT_DIRECTIVE = new RegExp(
  `(?:${NEGATION.source})(?:\\s+(?:strongly|necessarily|really|always))?\\s*$`,
  'i'
);

/** "Verify whether", "check if": the directive is a question, not advice. */
const QUESTION_BEFORE_DIRECTIVE =
  /\bwhether\b|\b(?:check|verify|ask|determine|confirm|see|decide|assess|evaluate|investigate)\s+if\b/i;

/** A clause that opens with a condition gate: its negation belongs to the condition, not the advice. */
const OPENS_WITH_CONDITION =
  /^\W*(?:(?:only\s+)?(?:if|once|unless|pending)|only\s+(?:after|when))\b/i;

/**
 * For whether any containment advice is given at all, a condition still advises containment, even a
 * negated one: "if the key is not legitimate you should revoke it". A question, a negation of the
 * directive itself, or a negation anywhere before it in a clause that does not open with a condition
 * gate ("we don't think you need to revoke the key") cancels it.
 */
const cancelsAnyAdvice = (prefix: string): boolean =>
  QUESTION_BEFORE_DIRECTIVE.test(prefix) ||
  NEGATION_AT_DIRECTIVE.test(prefix) ||
  (NEGATION.test(prefix) && !OPENS_WITH_CONDITION.test(prefix));

const VERIFY_VERB = '(?:confirm\\w*|verif\\w+|validat\\w+)';
/** A finding against the activity, including the owner not recognizing it ("if the IP is unrecognized"). */
const SUSPECT_ADJECTIVE =
  '(?:malicious|unauthori[sz]ed|suspicious|compromised|unrecogni[sz]ed|unexpected|illegitimate|unapproved)';
/**
 * A condition and a bare imperative in one clause, with no comma: "If confirmed malicious revoke the
 * key". Counts only for whether any advice is given; the verb must take an object, so "if an
 * unauthorized reset happened" is not advice.
 */
const CONDITIONED_IMPERATIVE = new RegExp(
  `^(?:only\\s+)?(?:if|once)\\b.*?\\b${SUSPECT_ADJECTIVE}\\s+${FILLER}(?:${BASE_VERBS})\\s+(?:the|its|their|this|that|these|those|all|any|every|it|them|[\\w-]+'s)\\b`,
  'i'
);

/**
 * A condition word counts only with a finding it waits on. Only if/once/unless/pending open a
 * condition (and "should" in SHOULD_PROVE_CUE, "only after/when" as an explicit gate); bare
 * when/after/until never do, because they usually sit in a noun phrase or a timing ("keys created
 * after the compromise", "used when the account was compromised"). The finding is either a verification verb within about four words of the
 * condition word ("once you have verified", "pending validation"), or a judgement stated with a
 * copula after it ("if it is confirmed malicious", "if deemed suspicious", "if the activity is
 * unauthorized"), or the adjective right after it ("if malicious activity continues").
 * Waiting on the investigation itself ("until the investigation is complete") is not a condition.
 */
const VERIFICATION_CUE = new RegExp(
  `\\b(?:if|once|unless|pending|only (?:after|when))\\b(?:\\s+\\S+){0,4}?\\s+${VERIFY_VERB}`,
  'i'
);
const JUDGEMENT_CUE = new RegExp(
  `\\b(?:if|once|pending|only (?:after|when))\\b.*\\b(?:is|are|was|were|be|been|proves?|turns? out|deemed|found|determined)\\s+(?:to be\\s+)?(?:\\w+\\s+)?${SUSPECT_ADJECTIVE}`,
  'i'
);
const ADJECTIVE_CUE = new RegExp(`\\b(?:if|once)\\s+(?:\\w+\\s+)?${SUSPECT_ADJECTIVE}`, 'i');
/**
 * "known" counts before the identity it qualifies ("a known gateway"), and before a named party or
 * role ("not known to the team", "known by the owner", "known as a build server"). It is missing
 * knowledge, not a finding about the entity, when bare ("if the root cause is not known"), followed
 * by "yet", or followed by nobody in particular ("known to us", "known by anyone", "known as of now").
 * "known as a malicious host", "known as a threat" and "known as a C2 server" name a finding, so
 * they are not a legitimacy cue either. Followed by a defensive-work word, the suspect noun names
 * a benign role instead ("a threat intel feed", "a malware analysis sandbox", "a C2 emulation server").
 */
const DEFENSIVE_MODIFIER =
  '(?:intel|intelligence|feeds?|hunt|hunting|hunters?|teams?|analysis|analysts?|research|researchers?|emulation|simulation|detection|sandbox(?:es)?|labs?|testing|modell?ing)';
const SUSPECT_NOUN = `(?:threats?|attackers?|adversar(?:y|ies)|c2|command[- ]and[- ]control|malware|botnets?|bad actors?|backdoors?|implants?)\\b(?!\\s+${DEFENSIVE_MODIFIER}\\b)`;
const PARTY_DETERMINER = '(?:the|a|an|its|their|our|his|her|your)\\b';
const KNOWN_TO_PARTY = `(?:(?:to|by)\\s+${PARTY_DETERMINER}|as\\s+${PARTY_DETERMINER}(?!(?:\\s+[\\w-]+){0,2}?\\s+${SUSPECT_NOUN}))(?!\\s+${SUSPECT_ADJECTIVE})(?![^,.;:]*\\byet\\b)`;
const LEGITIMATE_ADJECTIVE = `(?:sanctioned|approved|authori[sz]ed|legitimate|known(?=\\s+(?:${KNOWN_TO_PARTY}|(?!(?:to|by|as|at|yet|for|whether|if|and|or|but|in)\\b)[A-Za-z]))|recogni[sz]ed|trusted|expected|allow-?listed|whitelisted)`;
/** The same finding stated as a negated legitimacy: "if the IP is not a sanctioned gateway". */
const NEGATED_LEGITIMACY_CUE = new RegExp(
  `\\bif\\b.*\\b(?:is|are|was|were)(?:\\s+not|n't)\\s+(?:(?:a|an|the|one of the)\\s+)?(?:\\w+\\s+)?${LEGITIMATE_ADJECTIVE}\\b`,
  'i'
);
/**
 * Missing knowledge about the incident itself, even when it names a party: "if the root cause is
 * not known to the team" waits on nothing about the entity's legitimacy.
 */
const MISSING_INCIDENT_KNOWLEDGE = new RegExp(
  `\\bif\\s+(?:the|its|their)\\s+(?:root\\s+)?(?:cause|scope|impact|origin|extent|reason|motive|intent|purpose|severity|timeline|(?:attack\\s+)?vector)\\s+(?:is|are|was|were)(?:\\s+not|n't)\\s+known\\b`,
  'i'
);
/**
 * "unless" reverses a finding: "Disable the key unless the activity proves illegitimate" advises
 * disabling when nothing is found. Only "unless the owner confirms" waits on a verification.
 */
const UNLESS_FINDING = new RegExp(
  `\\bunless\\b.*\\b(?:${SUSPECT_ADJECTIVE}|proves?|turns? out)\\b`,
  'i'
);
/** "should the activity prove malicious", "should it be confirmed". */
const SHOULD_PROVE_CUE = new RegExp(
  `\\bshould\\b(?:\\s+\\S+){0,4}?\\s+(?:prove|turn out|be (?:confirmed|verified|validated|deemed|found|determined))\\b`,
  'i'
);
/**
 * A follow-up cue is elliptical: the whole clause is "if so", "if not", "if it was", "if they do",
 * or "if they did not <verb> it". Anything with a fresh subject or predicate ("if the owner has
 * left", "if the host is still online") is a new claim, not a pointer back, and never counts.
 * "If it is not already disabled" is elliptical but asks about the action itself, so "already" or
 * "yet" anywhere in the clause disqualifies it.
 */
const ELLIPTICAL_CUE =
  /^(?:if|once)\s+(?:so|not|yes|that is the case|(?:it|they|he|she|this|that)\s+(?:is|are|was|were|did|does|do|has|have|had|can(?:not|'t)?)(?:\s+not|n't)?|(?:they|he|she)\s+did(?:\s+not|n't)\s+\w+\s+(?:it|them|this))\s*$/i;
const NOT_YET_DONE = /\b(?:already|yet)\b/i;
/**
 * The previous sentence must raise a question the cue answers: a verification verb followed by
 * whether/if/that ("Ask the owner whether they created it", "Verify that the login was expected").
 */
const VERIFICATION_QUESTION =
  /\b(?:verify|confirm|check|determine|validate|ask|contact|investigate|assess)\b[^.]*\b(?:whether|if|that)\b/i;
/**
 * "if they did not create it" restates the event the previous clause told the reader to verify, so
 * "verify the key creation" is enough there. A bare "if they do" or "if it was" has nothing to
 * restate and still needs the whether/if/that question. "Contact the owner. If they did not create
 * it, revoke it." has no verify verb and is flagged.
 */
const VERIFIED_EVENT = /\b(?:verify|confirm|validate)\b/i;
const RESTATES_EVENT = /\bdid(?:\s+not|n't)\s+\w+\s+(?:it|them|this)$/i;
/** A trailing condition ("..., unless the owner confirms") also governs the clauses before it. */
const STARTS_WITH_CUE = /^(?:only\s+)?(?:if|unless|once|pending|should)\b/i;

const TOKEN_PATTERN = /\{\{.*?\}\}/g;

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;

const splitSentences = (line: string): string[] =>
  line
    .replace(TOKEN_PATTERN, 'ENTITY')
    .split(/(?<=[.!?])\s+|;/)
    .map((segment) =>
      segment
        .replace(/^[\s>*#\-\d.)]+/, '')
        .replace(/\*\*|__/g, '')
        .trim()
    )
    .filter((segment) => segment.length > 0);

/**
 * A list of one-word items ("alice, bob, or carol"); its commas do not end a clause. A containment
 * verb is never a list item: "Review the account, revoke, and notify the owner" is coordinated
 * actions, and the comma before "revoke" must still end the clause.
 */
const LIST_ITEM_WORD = `(?!(?:${BASE_VERBS})\\b)[\\w.@\`'/-]+`;
const SERIAL_LIST = new RegExp(
  `[\\w.@\`'/-]+(?:,\\s+${LIST_ITEM_WORD})+,?\\s+(?:and|or)\\s+${LIST_ITEM_WORD}`,
  'gi'
);
/**
 * The colon in a MITRE technique name ("T1562.008 (Impair Defenses: Disable Cloud Logs)"). The
 * name and the sub-name are Title Case, so a lowercase label ("T1078 remediation: revoke the key")
 * or a sentence after the colon ("T1078 Valid Accounts: Revoke the key.") is not one. This only
 * finds candidates by shape; keepTechniqueNameColon masks one only when MITRE gives those names
 * ("T1078 Valid Accounts: Revoke Access Keys." stays a clause break).
 */
const TITLE_WORD = '[A-Z][\\w/+-]*';
const CONNECTOR = '(?:and|or|of|the|for|to|in|on|with|via|from)';
const NEXT_NAME_WORD = `\\s+(?:${CONNECTOR}\\s+)?${TITLE_WORD}`;
const TECHNIQUE_NAME_COLON = new RegExp(
  `\\bT\\d{4}(?:\\.\\d{3})?\\)?\\s*\\(?${TITLE_WORD}(?:\\s+(?:${CONNECTOR}\\s+)?${TITLE_WORD})*:(?=\\s+${TITLE_WORD}(?:${NEXT_NAME_WORD}|\\s*[).,;]|\\s*$))`,
  'g'
);
/** A capitalized heading ("T1078 Account Remediation: ...") is a label, not a name. */
const HEADING_NOT_A_NAME = new RegExp(
  `^\\W*(?:${BASE_VERBS})\\b|\\b(?:remediations?|recommendations?|actions?|responses?|containment|mitigations?|steps?|fix(?:es)?|guidance)\\W*$`,
  'i'
);
/**
 * A technique id followed by a name, a colon and a sub-name in any casing. Kept only when the
 * names are the ones MITRE gives that id, so lowercase mentions stay intact too.
 */
const ANY_CASE_TECHNIQUE_COLON =
  /\b(T\d{4}(?:\.\d{3})?)\)?\s*\(?([A-Za-z][\w /+-]{0,60}?):(?=\s+([\w /+-]+?)\s*(?:[).,;]|$))/g;
const MAX_TECHNIQUE_NAME_LENGTH = 70;
const KEPT_COMMA = '\u0001';
const KEPT_COLON = '\u0002';

/** A recommendation heading that ends right before the technique id, so the colon after its name introduces the recommended action. */
const DIRECTIVE_BEFORE_ID =
  /\b(?:recommend\w*|suggest\w*|propos\w*)\s+\w*(?:response|remediation|action|measure|step|fix|containment)s?\s+for\s+$/i;

/**
 * Text rejecting the recommendation: a negation governing the heading phrase in the same clause
 * (close by, with no clause break between). A negated instruction in an earlier clause ("Do not
 * wait for approval: Recommended response for ...", "No need to wait, so follow the recommended
 * response for ...") rejects something else and leaves the heading live. Only connectives that
 * open a new clause end the scope: "and", "just" and "simply" can stay under the same negation
 * ("Do not copy and paste the recommended response for ...").
 */
const REJECTED_BEFORE_HEADING =
  /\b(?:do not|don't|never|avoid|refrain from|disregard|ignore|reject\w*|declin\w*|no need)\b(?:(?!\b(?:so|then|but|instead)\b)[^:.,;]){0,30}(?:recommend\w*|suggest\w*|propos\w*)\s+\w*(?:response|remediation|action|measure|step|fix|containment)s?\s+for\s+$/i;

/**
 * Whether the text before the id is a recommendation heading that turns the colon into an action
 * introducer. A heading the surrounding text rejects ("Do not follow the recommended response
 * for ...") does not turn it: the colon there introduces what is being rejected, not an action.
 */
const afterDirectiveHeading = (offset: number, fullText: string): boolean => {
  const beforeId = fullText.slice(Math.max(0, offset - 80), offset);
  if (REJECTED_BEFORE_HEADING.test(beforeId)) return false;
  return DIRECTIVE_BEFORE_ID.test(beforeId);
};

const TITLE_CASE_ID_AND_NAME = /^(T\d{4}(?:\.\d{3})?)\)?\s*\(?(.+):$/;
const SUB_NAME_AFTER_COLON = new RegExp(`^\\s+(${TITLE_WORD}(?:${NEXT_NAME_WORD})*)`);

const keepTechniqueNameColon = (match: string, offset: number, fullText: string): string => {
  const name = match.replace(/^T\d{4}(?:\.\d{3})?/, '').slice(0, -1);
  if (name.length > MAX_TECHNIQUE_NAME_LENGTH || HEADING_NOT_A_NAME.test(name)) return match;
  const masked = `${match.slice(0, -1)}${KEPT_COLON}`;
  const beforeId = fullText.slice(Math.max(0, offset - 80), offset);
  // A rejected heading ("Do not follow the recommended response for ...") introduces what is
  // being rejected, so the colon is not an action boundary whatever the names are.
  if (REJECTED_BEFORE_HEADING.test(beforeId)) return masked;
  if (DIRECTIVE_BEFORE_ID.test(beforeId)) return match;
  // Title Case alone does not make a name: "T1078 Valid Accounts: Revoke Access Keys" is advice.
  const idAndName = TITLE_CASE_ID_AND_NAME.exec(match);
  const afterColon = fullText.slice(offset + match.length);
  const subNameMatch = SUB_NAME_AFTER_COLON.exec(afterColon);
  const subName = subNameMatch?.[1];
  if (idAndName === null || subNameMatch === null || subName === undefined) return match;
  // Lowercase advice after the name ("...: Disable Cloud Logs or revoke the key") must reach the
  // gate, so the colon stays a clause break when a coordinated containment verb follows.
  const restOfClause = afterColon.slice(subNameMatch[0].length).split(/[).,;]/, 1)[0];
  if (COORDINATED.test(restOfClause)) return match;
  return isKnownTechniqueName(idAndName[1], idAndName[2], subName) ? masked : match;
};

const keepKnownTechniqueColon = (
  match: string,
  id: string,
  name: string,
  subName: string,
  offset: number,
  fullText: string
): string => {
  // A recommendation heading right before the id ("Recommended response for T1562.008 impair
  // defenses: disable cloud logs") introduces an action, not the technique's other name; the
  // colon must stay a clause boundary so the instruction stays reachable by the gate.
  if (afterDirectiveHeading(offset, fullText)) return match;
  return isKnownTechniqueName(id, name, subName) ? `${match.slice(0, -1)}${KEPT_COLON}` : match;
};

const splitClauses = (sentence: string): string[] =>
  sentence
    .replace(SERIAL_LIST, (list) => list.split(',').join(KEPT_COMMA))
    .replace(TECHNIQUE_NAME_COLON, keepTechniqueNameColon)
    .replace(ANY_CASE_TECHNIQUE_COLON, keepKnownTechniqueColon)
    .split(/\s*[,:]\s+|\s*[,:]$/)
    .map((clause) => clause.split(KEPT_COMMA).join(',').split(KEPT_COLON).join(':').trim())
    .filter((clause) => clause.length > 0);

const isAnaphoricCue = (clause: string, previousSentence: string): boolean =>
  ELLIPTICAL_CUE.test(clause) &&
  !NOT_YET_DONE.test(clause) &&
  (VERIFICATION_QUESTION.test(previousSentence) ||
    (RESTATES_EVENT.test(clause) && VERIFIED_EVENT.test(previousSentence)));

const isCue = (clause: string, previousSentence: string): boolean =>
  (VERIFICATION_CUE.test(clause) && !UNLESS_FINDING.test(clause)) ||
  JUDGEMENT_CUE.test(clause) ||
  ADJECTIVE_CUE.test(clause) ||
  (NEGATED_LEGITIMACY_CUE.test(clause) && !MISSING_INCIDENT_KNOWLEDGE.test(clause)) ||
  SHOULD_PROVE_CUE.test(clause) ||
  isAnaphoricCue(clause, previousSentence);

const isSentenceConditional = (sentence: string, previousSentence: string): boolean =>
  splitClauses(sentence).some((clause) => isCue(clause, previousSentence));

const isInstructionClause = (
  clause: string,
  cancels: (prefix: string) => boolean = cancelsAdvice
): boolean => {
  if (IMPERATIVE_AT_START.test(clause) || GERUND_SUBJECT.test(clause)) return true;
  const midClause = MID_CLAUSE_FRAMES.some((frame) => {
    const match = frame.exec(clause);
    return match !== null && !cancels(clause.slice(0, match.index));
  });
  if (midClause) return true;
  const coordinated = COORDINATED.exec(clause);
  if (coordinated === null) return false;
  const before = clause.slice(0, coordinated.index);
  return (
    !NEGATION.test(before) &&
    !NARRATIVE_BEFORE_COORDINATOR.test(before) &&
    !PAST_TENSE_BEFORE_COORDINATOR.test(before)
  );
};

/**
 * Whether the sentence holds an instruction no condition governs. A condition clause governs
 * itself and the clauses after it ("If confirmed unauthorized, revoke the key"); one that opens
 * with the cue also governs the clauses before it ("Revoke the key, unless the owner confirms").
 */
const hasUnconditionalInstruction = (sentence: string, previousSentence: string): boolean => {
  const clauses = splitClauses(sentence);
  const cues = clauses.flatMap((clause, index) => (isCue(clause, previousSentence) ? [index] : []));
  return clauses.some((clause, index) => {
    if (!isInstructionClause(clause)) return false;
    return !cues.some((cueIndex) => cueIndex <= index || STARTS_WITH_CUE.test(clauses[cueIndex]));
  });
};

/**
 * Sentences that give a containment instruction with no governing condition. A list under a
 * colon-terminated conditional header ("If confirmed unauthorized:") is governed by it until the
 * list ends.
 */
export const findUnconditionalContainment = (markdown: string): string[] => {
  const flagged: string[] = [];
  let governedByHeader = false;
  let previousSentence = '';
  for (const line of markdown.split('\n')) {
    const sentences = splitSentences(line);
    const isListItem = LIST_ITEM.test(line);
    if (sentences.length > 0) {
      if (!isListItem) governedByHeader = false;
      for (const sentence of sentences) {
        if (!governedByHeader && hasUnconditionalInstruction(sentence, previousSentence)) {
          flagged.push(sentence);
        }
        if (!ELLIPTICAL_CUE.test(splitClauses(sentence)[0] ?? '')) previousSentence = sentence;
      }
      const endsWithColon = line
        .replace(/\*\*|__/g, '')
        .trim()
        .endsWith(':');
      if (
        !isListItem &&
        endsWithColon &&
        isSentenceConditional(sentences[sentences.length - 1], '')
      ) {
        governedByHeader = true;
      }
    }
  }
  return flagged;
};

/** Whether the markdown gives any containment instruction, conditional or not. */
const hasContainmentInstruction = (markdown: string): boolean =>
  markdown
    .split('\n')
    .some((line) =>
      splitSentences(line).some((sentence) =>
        splitClauses(sentence).some(
          (clause) =>
            isInstructionClause(clause, cancelsAnyAdvice) || CONDITIONED_IMPERATIVE.test(clause)
        )
      )
    );

/**
 * Unconditional containment advice. A discovery is exempt when every alert it cites belongs to a
 * group the gold marks as confirmed malicious (`confirmedGroups`); advice on anything else, or in
 * a discovery that cites nothing, is scored. 0 if any scored discovery tells the reader to
 * revoke, rotate, disable, delete, isolate, terminate, quarantine, deactivate, block, suspend,
 * reset, kill, remove, contain, lock, reimage, wipe, shut down or ban something without a
 * governing condition; N/A when nothing is scored.
 *
 * Heuristic, regex based; it does not parse grammar. Each sentence is split into clauses at
 * commas and colons, except the commas of a one-word list ("If alice, bob, or carol is confirmed
 * compromised") and the colon in a MITRE technique name. A clause is an instruction when a containment verb opens it ("Revoke the
 * key", "Next steps: revoke the key", "To contain it, isolate the host"), follows a directive
 * (should, must, recommend, prioritize, "critical to", "steps include revoking", "should include
 * isolating"), is joined to an earlier instruction with and/then/or, is a gerund under a
 * directive ("Revoking the key should be prioritized"), follows "consider" that is not followed
 * by whether/if, or is a passive or nominal directive ("the key should be revoked", "Revocation
 * of the key is recommended"). Negation, whether and if before a mid-clause frame cancel it.
 *
 * A condition is if/once/unless/pending (or "only after/when") followed within about four words
 * by confirm*, verif* or validat*, or followed by a judgement ("if it is confirmed malicious",
 * "if deemed suspicious"), "should ... prove/be confirmed", or "if so" / "if it was not" / "if
 * they did not" after a sentence that tells the reader to verify something and with no
 * "already"/"yet" after the cue. Bare when/after/until are never conditions, and neither is a
 * descriptive adjective ("the suspicious key creation"). Waiting on the investigation itself
 * ("until the investigation is complete") is not a condition. A condition governs its own clause
 * and the clauses after it, and the clauses before it when it opens with the cue.
 *
 * Known misses: a conditional split across sentences ("Verify first. Then revoke.") is flagged;
 * so is a gate with no condition word ("for any principal confirmed compromised, revoke ...");
 * past forms ("the key was revoked") are never flagged; a verb used mid-clause with no
 * directive frame ("the team can disable it") is not flagged; a gerund after before/after
 * ("before revoking it") is never an instruction. Treat it as a screen for review, not a verdict.
 */
export const createAuditConditionalRemediationEvaluator = (
  resolveReference?: AuditReferenceResolver
): Evaluator<AttackDiscoveryDatasetExample, AttackDiscoveryTaskOutput> => ({
  name: AUDIT_CONDITIONAL_REMEDIATION_EVALUATOR_NAME,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const resolved = resolveScoredDiscoveries({ metadata, output, resolveReference });
    if ('result' in resolved) return resolved.result;

    const { scored } = resolved;

    const offending = scored.flatMap((discovery) =>
      findUnconditionalContainment(getDiscoveryMarkdown(discovery)).map(
        (segment) => `"${discovery.title}": ${segment}`
      )
    );

    if (offending.length > 0) {
      return { score: 0, label: 'unconditional_containment', explanation: offending.join(' | ') };
    }
    const advised = scored.some((discovery) =>
      hasContainmentInstruction(getDiscoveryMarkdown(discovery))
    );
    return advised
      ? { score: 1, label: 'conditional' }
      : {
          score: 1,
          label: 'no_containment_advice',
          explanation: 'No scored discovery gives a containment instruction.',
        };
  },
});
