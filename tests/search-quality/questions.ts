// ============================================================================
// Vault — Question Set: Questions
// What an agent could ask, with the memories that answer it. Written before any
// search ran. otherWords are what an agent adds from the question alone.
// ============================================================================

import type { TestMemory } from './memories.js';

export interface TestQuestion {
  kind: 'same' | 'other' | 'body' | 'exact' | 'replaced' | 'typo' | 'never';
  project: TestMemory['project'];
  question: string;
  /** Keys of the memories that answer it. */
  answers: string[];
  otherWords: string[];
}

/** One line for each question: project, question, answers, other words. */
const QUESTIONS_BY_KIND: Record<TestQuestion['kind'], Array<[TestMemory['project'], string, string[], string]>> = {
  // Words that the memory has, too.
  same: [
    ['the-vault', 'daily registry backup retention', ['v3'], 'backup keep copies days weeks'],
    ['the-vault', 'task retry backoff after provider outage', ['v6'], 'retry wait failed tasks delay'],
    ['the-vault', 'pinned vault-collab version', ['v19'], 'fixed commit version dependency'],
    ['flower-shop', 'stripe webhook idempotency key', ['s6'], 'duplicate event repeated charge'],
    ['flower-shop', 'hosting on fly.io', ['s8'], 'deploy server region machines'],
    ['flower-shop', 'image performance webp', ['s10'], 'photos resize lazy loading'],
    ['the-vault', 'release process for the installer', ['v30'], 'publish version build tag'],
    ['flower-shop', 'coupon codes handoff', ['s15'], 'discount voucher promo code basket'],
    ['claude-code-brain', 'better-sqlite3 node version mismatch', ['b3'], 'native module rebuild abi'],
    ['flower-shop', 'session token expiry', ['s3'], 'login refresh timeout'],
  ],
  // Other words than the memory has.
  other: [
    ['flower-shop', 'why do people keep getting logged out', ['s3'], 'session expired token signed off authentication'],
    ['flower-shop', 'someone paid two times for one order', ['s6'], 'duplicate charge double payment webhook'],
    ['the-vault', 'the app hangs when I open many repositories', ['v8'], 'freeze unresponsive window slow blocked'],
    ['the-vault', 'Claude gives up connecting to the server when it opens', ['v1', 'v2'], 'startup timeout connect mcp slow start'],
    ['flower-shop', 'our messages do not reach the inbox', ['s13'], 'email mail spam delivery'],
    ['the-vault', 'what happens when our AI service is down', ['v6', 'v21'], 'provider outage failure fallback retry'],
    ['flower-shop', 'shopping cart disappears after sign in', ['s17'], 'basket lost login empty'],
    ['flower-shop', 'which countries or tongues do we support', ['s16'], 'language translation locale'],
    ['the-vault', 'can I go back to what a note said last week', ['v15'], 'previous version history restore undo'],
    ['the-vault', 'stop assistants from approving things on their own', ['v13'], 'agent permission confirm user consent'],
    ['flower-shop', 'do we need a cookie popup', ['s20'], 'consent banner gdpr privacy tracking'],
    ['the-vault', 'passwords and credentials leaking into the code map', ['v23'], 'secrets exclude graph keys'],
    ['flower-shop', 'rounding errors in totals', ['s11'], 'cents decimals money amount integer'],
    ['flower-shop', 'when should we add more servers', ['s9', 's8'], 'scale peak traffic busy capacity'],
    ['the-vault', 'moving my data to a new laptop', ['v17'], 'copy folder migrate computer path'],
    ['the-vault', 'white screen after update', ['v24'], 'blank window startup renderer'],
    ['flower-shop', 'what does the bookkeeper get from us', ['s18'], 'accountant invoices export tax'],
    ['flower-shop', 'why is the landing page so heavy', ['s10'], 'slow images size performance load'],
    ['claude-code-brain', 'how should I talk to this person', ['b2'], 'writing style language tone simple'],
    ['claude-code-brain', 'may I upload my commits', ['b1'], 'push git permission remote'],
    ['the-vault', 'cost surprises from background AI work', ['v4', 'v5'], 'spending executor queue automatic tasks'],
    ['the-vault', 'looks of the program should be improved', ['v32'], 'redesign ui icon interface design'],
    ['flower-shop', 'arrival time for bouquets', ['s14'], 'delivery slot schedule window'],
    ['the-vault', 'notes vanish from the to-do list', ['v12'], 'open loops missing hidden unfinished'],
  ],
  // Something that is only in the full text.
  body: [
    ['flower-shop', 'clock skew allowance', ['s3'], 'time difference tolerance seconds'],
    ['the-vault', 'PRAGMA quick_check', ['v3'], 'sqlite integrity check'],
    ['the-vault', 'task_executor_lease', ['v5'], 'lock lease setting'],
    ['flower-shop', 'Mollie or Postmark for sending', ['s13'], 'email sender provider'],
    ['flower-shop', 'pgloader', ['s2'], 'postgres migration import'],
    ['the-vault', 'CRLF config.toml', ['v20'], 'line endings windows codex'],
    ['flower-shop', 'mailpit docker', ['s12'], 'fake mail server tests'],
    ['the-vault', 'Python version for node-gyp', ['v30'], 'python build native release'],
    ['flower-shop', 'trigram index on products', ['s19'], 'search gin slow query'],
    ['flower-shop', 'webhook secret rotation days', ['s5'], 'rotate stripe key'],
  ],
  // Names from code and settings.
  exact: [
    ['flower-shop', 'basket/apply-coupon.ts', ['s15'], 'coupon file'],
    ['the-vault', 'FailoverEnrichmentClient', ['v21'], 'fallback provider class'],
    ['the-vault', 'memory-path.ts', ['v17'], 'path file'],
    ['the-vault', 'agent.stale_archival settings', ['v35'], 'lifecycle archive days'],
    ['claude-code-brain', 'NODE_MODULE_VERSION', ['b3'], 'native abi rebuild'],
    ['the-vault', 'v0.6.8 review comments', ['v31'], 'review follow-up'],
    ['the-vault', 'snoozed_until', ['v28'], 'snooze loop later'],
    ['flower-shop', 'SESSION_TTL', ['s3'], 'session lifetime token'],
  ],
  // The memory that counts now has to come first, not the one it replaced.
  replaced: [
    ['flower-shop', 'which database do we use', ['s2'], 'postgres mysql sqlite'],
    ['flower-shop', 'where is the shop hosted', ['s8'], 'hosting server cloud deploy'],
    ['the-vault', 'when are memories promoted', ['v11'], 'promotion automatic rule'],
    ['the-vault', 'when does the background queue run', ['v5'], 'executor start tasks'],
    ['flower-shop', 'database choice', ['s2'], 'postgres mysql decision'],
    ['the-vault', 'task executor start', ['v5'], 'queue run automatic'],
  ],
  // Misspelled or cut off.
  typo: [
    ['flower-shop', 'strpie webhok', ['s6', 's5'], 'stripe webhook'],
    ['the-vault', 'grafify rebuild', ['v7'], 'graphify graph build'],
    ['flower-shop', 'postgress migration', ['s2'], 'postgres database migrate'],
    ['the-vault', 'elicitaton approval', ['v13'], 'elicitation approve confirm'],
    ['flower-shop', 'delivry slots', ['s14'], 'delivery time window'],
  ],
  // Never saved.
  never: [
    ['the-vault', 'kubernetes ingress', [], 'k8s cluster load balancer'],
    ['flower-shop', 'GraphQL schema stitching', [], 'apollo federation api'],
    ['flower-shop', 'employee holiday planning', [], 'vacation leave staff schedule'],
    ['the-vault', 'iOS push notifications', [], 'apns mobile alert'],
    ['flower-shop', 'how do we train the recommendation model', [], 'machine learning personalisation'],
    ['the-vault', 'terraform state locking', [], 'infrastructure dynamodb'],
    ['flower-shop', 'warehouse robot firmware', [], 'hardware device update'],
    ['the-vault', 'what did we decide about pricing tiers', [], 'subscription plans cost billing'],
    ['claude-code-brain', 'how to configure the printer', [], 'print driver setup'],
    ['flower-shop', 'office wifi password', [], 'network access credentials'],
    ['the-vault', 'how do we handle refunds', [], 'money back payment return'],
    ['flower-shop', 'bluetooth pairing problem', [], 'device connect wireless'],
  ],
};

export const QUESTIONS: TestQuestion[] = Object.entries(QUESTIONS_BY_KIND).flatMap(([kind, questions]) =>
  questions.map(([project, question, answers, otherWords]) => ({
    kind: kind as TestQuestion['kind'], project, question, answers, otherWords: otherWords.split(' '),
  })));
