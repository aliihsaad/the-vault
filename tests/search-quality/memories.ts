// ============================================================================
// Vault — Question Set: Memories
// What the test vault knows. The memories of the-vault are based on this
// repository's public history, all others are made up.
// ============================================================================

import type { MemoryType, PriorityValue } from '../../packages/core/src/rules/controlled-values.js';

export interface TestMemory {
  key: string;
  project: 'the-vault' | 'flower-shop' | 'claude-code-brain';
  memoryType: MemoryType;
  title: string;
  subject: string;
  summary: string;
  content?: string;
  keywords: string[];
  tags: string[];
  daysAgo: number;
  promoted?: boolean;
  priority?: PriorityValue;
  nextSteps?: string[];
  /** The key of the older memory that this one took the place of. */
  supersedes?: string;
}

export const MEMORIES: TestMemory[] = [
  {
    key: 'v1', project: 'the-vault', memoryType: 'summary',
    title: 'Startup took 40-50 seconds on Windows', subject: 'MCP startup timeout',
    summary: 'Every start read and hashed all memory files for a migration that had already run, before answering the client. With about 4,650 files that Windows had not opened recently this took 40-50 seconds, past the 30-second limit in Claude Code.',
    content: 'The snapshot is now taken only until the migration is recorded. An unreadable file or broken link in the memory folders can no longer stop Vault from opening.',
    keywords: ['mcp', 'startup', 'timeout', 'migration'], tags: ['bug', 'performance'], daysAgo: 8,
  },
  {
    key: 'v2', project: 'the-vault', memoryType: 'decision',
    title: 'Answer the handshake first, open the vault on the first tool call', subject: 'MCP lazy vault opening',
    summary: 'The server answers the handshake first and opens the vault on the first tool call. If the vault cannot be opened, that call returns the reason and the next call tries again, instead of the server exiting.',
    keywords: ['mcp', 'handshake', 'lazy'], tags: ['architecture'], daysAgo: 8, promoted: true,
  },
  {
    key: 'v3', project: 'the-vault', memoryType: 'reference',
    title: 'Daily registry backups', subject: 'Automatic database backups',
    summary: 'The desktop app and the MCP server back up the registry database once a day to backups/auto in the Vault root, check the copy, and keep the newest 7 plus one per week for the 4 weeks before.',
    content: 'A failed backup is written to the activity log. Uses the better-sqlite3 online backup API and PRAGMA quick_check on the copy.',
    keywords: ['backup', 'sqlite', 'restore'], tags: ['reliability'], daysAgo: 8,
  },
  {
    key: 'v4', project: 'the-vault', memoryType: 'decision',
    title: 'Start the task executor by hand', subject: 'Background task queue',
    summary: 'Queued tasks run only after pressing Start executor in the app, so nobody is surprised by AI costs.',
    keywords: ['tasks', 'executor', 'queue'], tags: ['architecture'], daysAgo: 150, promoted: true,
  },
  {
    key: 'v5', project: 'the-vault', memoryType: 'decision',
    title: 'Work through the queue whenever Vault is open', subject: 'Background task queue',
    summary: 'The queue is now worked through whenever the desktop app or an MCP client has Vault open. Before, it only ran after pressing Start executor, so tasks piled up. One process at a time does the work, another takes over when it closes.',
    content: 'Starts two minutes in, a minute after the first check for a due backup. Lease of 90 seconds in the settings table, key task_executor_lease.',
    keywords: ['tasks', 'executor', 'queue', 'lease'], tags: ['architecture'], daysAgo: 8, supersedes: 'v4',
  },
  {
    key: 'v6', project: 'the-vault', memoryType: 'summary',
    title: 'Failed tasks wait before the next try', subject: 'Task retry backoff',
    summary: 'A failed task goes behind the others and waits before its next try, from 1 minute up to 1 hour. When different tasks fail in a row the whole queue pauses for as long, so a provider outage no longer fails every task.',
    keywords: ['tasks', 'retry', 'backoff', 'outage'], tags: ['reliability'], daysAgo: 8,
  },
  {
    key: 'v7', project: 'the-vault', memoryType: 'summary',
    title: 'Graphs rebuilt whenever a file was read', subject: 'Graphify rebuild loop',
    summary: 'On Windows, reading a file whose last-access time is over an hour old fires a file-watcher change event, so agents, editors, git and the builds themselves kept queueing full rebuilds, 311 builds across 31 projects in about a day.',
    content: 'A change event now only queues a build when the file was written after the last build started; creates, deletes and renames still do.',
    keywords: ['graphify', 'watcher', 'rebuild'], tags: ['bug'], daysAgo: 83,
  },
  {
    key: 'v8', project: 'the-vault', memoryType: 'summary',
    title: 'Window froze while project graphs were built', subject: 'Graphify blocking the UI',
    summary: 'Before each build, Vault read every file of the project in the process that also draws the window. With many or large projects the window stopped responding for minutes. Vault now compares file names, sizes and dates instead.',
    content: 'Queued builds run one project at a time. Files over 50 MB are left out of the graph.',
    keywords: ['graphify', 'electron', 'responsiveness'], tags: ['bug', 'performance'], daysAgo: 7,
  },
  {
    key: 'v9', project: 'the-vault', memoryType: 'decision',
    title: 'Do not rewrite summaries after saving', subject: 'AI enrichment',
    summary: 'Post-save enrichment no longer rewrites summaries. The old polish step replaced the author\'s summary with model output that was cut off at the token limit, keeping no copy of the original.',
    content: 'Tag suggestions are unchanged. max_tokens was 200 in openrouter-client.ts.',
    keywords: ['enrichment', 'summary', 'data loss'], tags: ['decision', 'ai'], daysAgo: 84, promoted: true,
  },
  {
    key: 'v10', project: 'the-vault', memoryType: 'decision',
    title: 'Promote a memory after five recalls', subject: 'Automatic promotion',
    summary: 'Memories that are recalled five times become promoted long-term knowledge without anybody asking, so that useful ones rise on their own.',
    keywords: ['promotion', 'recall', 'access count'], tags: ['lifecycle'], daysAgo: 190, promoted: true,
  },
  {
    key: 'v11', project: 'the-vault', memoryType: 'decision',
    title: 'Only the user promotes memories', subject: 'Honest promotion',
    summary: 'Vault no longer promotes memories by itself. Being in the same project was enough to count as used, so a handful of recalls that found nothing could promote a whole project. Heavy use is now only suggested, and promoted when the user accepts.',
    keywords: ['promotion', 'suggestion', 'review'], tags: ['lifecycle'], daysAgo: 1, supersedes: 'v10',
  },
  {
    key: 'v12', project: 'the-vault', memoryType: 'summary',
    title: 'Promoted memories lost their open loops', subject: 'Promotion replaced the status',
    summary: 'Promoted used to replace the status, so a promoted memory\'s open loop disappeared from every list and could not be closed in a batch. Promoted is now a label next to the status.',
    keywords: ['promotion', 'open loops', 'status'], tags: ['bug'], daysAgo: 1,
  },
  {
    key: 'v13', project: 'the-vault', memoryType: 'decision',
    title: 'Vault asks the user itself before anything that cannot be undone', subject: 'User approvals with elicitation',
    summary: 'Vault asks in the client, through MCP elicitation, before it deletes a memory for good, merges projects, answers a suggestion or turns off a gate. Before, an agent could approve its own requests and Vault recorded them as the user\'s.',
    content: 'If the client cannot show questions, the request waits in the desktop app under Reviews.',
    keywords: ['elicitation', 'approval', 'security'], tags: ['security', 'architecture'], daysAgo: 1, promoted: true,
  },
  {
    key: 'v14', project: 'the-vault', memoryType: 'summary',
    title: 'A misspelled merge target created a new project', subject: 'Project merge',
    summary: 'Merging now needs an existing project of the same kind, shows what will move and copies the database first. Before, a misspelled target created a new project and the original was deleted.',
    content: 'Either everything moves or nothing does.',
    keywords: ['merge', 'project', 'typo'], tags: ['bug', 'data loss'], daysAgo: 1,
  },
  {
    key: 'v15', project: 'the-vault', memoryType: 'decision',
    title: 'The database keeps every older version of a text', subject: 'Memory history',
    summary: 'Every change to a memory\'s text keeps the version before it, with the date and who replaced it. Triggers in the database do this, so edits by an older Vault process are kept too.',
    content: 'Table memory_versions, triggers in connection.ts. Versions are kept without a limit.',
    keywords: ['history', 'versions', 'triggers'], tags: ['architecture'], daysAgo: 0,
  },
  {
    key: 'v16', project: 'the-vault', memoryType: 'summary',
    title: 'Saving twice no longer stores it twice', subject: 'Duplicate saves',
    summary: 'Saving the same memory again returns the one that is there, with already_saved. Before, a log file that could not be written turned a finished change into an error, and trying again stored it a second time.',
    keywords: ['duplicate', 'idempotent', 'save'], tags: ['bug', 'reliability'], daysAgo: 0,
  },
  {
    key: 'v17', project: 'the-vault', memoryType: 'reference',
    title: 'The vault folder can move to another computer', subject: 'Portable vault paths',
    summary: 'Files were not found after copying the vault from Windows to Linux, and changes were written to the old place. Paths are now read whatever computer they were written on.',
    content: 'memory-path.ts. A Windows path created a folder named C: on Linux.',
    keywords: ['paths', 'portable', 'windows', 'linux'], tags: ['reliability'], daysAgo: 0,
  },
  {
    key: 'v18', project: 'the-vault', memoryType: 'summary',
    title: 'Edit form put old values back', subject: 'Desktop edit form',
    summary: 'The edit form sends only what you changed. Before, adding one tag could undo an agent\'s correction made while the form was open.',
    keywords: ['desktop', 'form', 'lost update'], tags: ['bug', 'ui'], daysAgo: 0,
  },
  {
    key: 'v19', project: 'the-vault', memoryType: 'decision',
    title: 'Run one fixed version of Vault Collab', subject: 'Pinned dependency',
    summary: 'Managed mode runs one fixed vault-collab commit instead of whatever is newest on its main branch.',
    content: 'Commit is set in setup-mcp.js as VAULT_COLLAB_REF.',
    keywords: ['vault-collab', 'pin', 'supply chain'], tags: ['security'], daysAgo: 8,
  },
  {
    key: 'v20', project: 'the-vault', memoryType: 'summary',
    title: 'Codex config broke with Windows line endings', subject: 'Client setup for Codex',
    summary: 'Connecting to Codex added a second vault-memory section when config.toml uses CRLF, which left Codex with an invalid config.',
    keywords: ['codex', 'config.toml', 'crlf'], tags: ['bug'], daysAgo: 8,
  },
  {
    key: 'v21', project: 'the-vault', memoryType: 'decision',
    title: 'Support a second AI provider through LLM-Hub', subject: 'AI provider roles',
    summary: 'Settings have a primary and a fallback provider, each with its own model. When the first one fails, the call goes to the other.',
    content: 'OpenRouter and any OpenAI-compatible endpoint. Class FailoverEnrichmentClient.',
    keywords: ['openrouter', 'llm-hub', 'failover'], tags: ['ai', 'architecture'], daysAgo: 170,
  },
  {
    key: 'v22', project: 'the-vault', memoryType: 'reference',
    title: 'Where API keys are stored', subject: 'Encrypted settings',
    summary: 'Keys are encrypted with Electron safeStorage, with an AES-256-GCM copy that the MCP server can read.',
    content: 'Settings keys end in _portable. Order: environment variable, portable copy, plain value.',
    keywords: ['api key', 'encryption', 'safestorage'], tags: ['security'], daysAgo: 170, priority: 'high',
  },
  {
    key: 'v23', project: 'the-vault', memoryType: 'decision',
    title: 'Keep secret files out of project graphs', subject: 'Graphify exclusions',
    summary: 'Builds exclude credential files such as credentials.json, *.pem, *.key, .npmrc, .ssh/ and .aws/. A .graphifyignore file excludes extra paths per project.',
    keywords: ['graphify', 'secrets', 'ignore'], tags: ['security'], daysAgo: 84, priority: 'high',
  },
  {
    key: 'v24', project: 'the-vault', memoryType: 'summary',
    title: 'Blank window after installing v0.6.1', subject: 'Renderer imported Node code',
    summary: 'The window stayed white on startup because the renderer bundle pulled in better-sqlite3 through the core package. The renderer now imports only the browser-safe entry.',
    content: 'Entry ./provider-resolution in packages/core/package.json.',
    keywords: ['electron', 'renderer', 'vite'], tags: ['bug'], daysAgo: 165,
  },
  {
    key: 'v25', project: 'the-vault', memoryType: 'plan',
    title: 'Remove the Spark voice assistant', subject: 'Spark removal',
    summary: 'The realtime voice extension is removed from the desktop app, with its overlay window and its CSS.',
    keywords: ['spark', 'voice', 'realtime'], tags: ['cleanup'], daysAgo: 200,
  },
  {
    key: 'v26', project: 'the-vault', memoryType: 'summary',
    title: 'Agents could not save to old projects', subject: 'Project classification',
    summary: 'Saves to projects from before v0.6.4 are refused until the project has a type. The desktop app has a small form for it under Projects.',
    content: 'Types are work_project and brain_context.',
    keywords: ['project type', 'legacy', 'classification'], tags: ['bug'], daysAgo: 2,
  },
  {
    key: 'v27', project: 'the-vault', memoryType: 'decision',
    title: 'Dedicated loops and memory loops in one list', subject: 'Open loops',
    summary: 'Both kinds of open loops show up together in recall, lists, counts and the desktop app. Nothing is converted, and dedicated loops keep their strict rules.',
    keywords: ['open loops', 'list'], tags: ['architecture'], daysAgo: 2,
  },
  {
    key: 'v28', project: 'the-vault', memoryType: 'summary',
    title: 'Snoozing a loop did nothing', subject: 'Loop snooze field',
    summary: 'The skills used a field that the tool ignored while it reported success. Replies now say how many loops are snoozed, and vault_update_memory takes snoozed_until.',
    keywords: ['snooze', 'skills', 'open loops'], tags: ['bug'], daysAgo: 2,
  },
  {
    key: 'v29', project: 'the-vault', memoryType: 'decision',
    title: 'Refuse fields that a tool does not have', subject: 'Strict tool input',
    summary: 'All tools refuse unknown fields instead of ignoring them, and name the closest project for a misspelled one.',
    content: 'register-tool.ts',
    keywords: ['mcp', 'validation', 'strict'], tags: ['architecture'], daysAgo: 2,
  },
  {
    key: 'v30', project: 'the-vault', memoryType: 'reference',
    title: 'Release steps for the Windows installer', subject: 'Release process',
    summary: 'Bump the version in every package.json, write the changelog, tag the commit, and let the release workflow build the NSIS installer on windows-2022.',
    content: 'Python 3.11 is needed for node-gyp. Run verify:packaged-runtime before publishing.',
    keywords: ['release', 'installer', 'nsis', 'ci'], tags: ['process'], daysAgo: 30, promoted: true, priority: 'canonical',
  },
  {
    key: 'v31', project: 'the-vault', memoryType: 'handoff',
    title: 'Open review comments for v0.6.8', subject: 'Review follow-up',
    summary: 'Seven review comments on background tasks and settings are fixed, two are left: the settings form and the tray menu.',
    keywords: ['review', 'settings'], tags: ['handoff'], daysAgo: 9, nextSteps: ['Fix the settings form', 'Fix the tray menu'],
  },
  {
    key: 'v32', project: 'the-vault', memoryType: 'plan',
    title: 'New icon and calmer screens', subject: 'App redesign',
    summary: 'The icon and the interface get a fresh look, with fewer colours and larger text.',
    keywords: ['icon', 'ui', 'redesign'], tags: ['design'], daysAgo: 2,
  },
  {
    key: 'v33', project: 'the-vault', memoryType: 'summary',
    title: 'Overview charts skipped quiet days', subject: 'Dashboard telemetry',
    summary: 'The overview uses a 7-day window and fills days without activity with zero.',
    keywords: ['charts', 'telemetry', 'dashboard'], tags: ['ui'], daysAgo: 200,
  },
  {
    key: 'v34', project: 'the-vault', memoryType: 'session',
    title: 'Worked on deleting projects', subject: 'Delete project',
    summary: 'Added a trash button on the project card with a confirmation. Contents used to move to the-vault always; the app now asks where they should go.',
    keywords: ['delete', 'project'], tags: ['ui'], daysAgo: 199,
  },
  {
    key: 'v35', project: 'the-vault', memoryType: 'decision',
    title: 'Clean-up never archives unfinished work', subject: 'Stale archival',
    summary: 'The lifecycle moves old memories from active to stale to archived, but skips those with open or snoozed next steps. Off by default.',
    content: 'Days: 30, 30, 60. Settings agent.stale_archival.*',
    keywords: ['lifecycle', 'archive', 'stale'], tags: ['lifecycle'], daysAgo: 2,
  },
  {
    key: 's1', project: 'flower-shop', memoryType: 'decision',
    title: 'Use MySQL for the shop database', subject: 'Database choice',
    summary: 'We use MySQL 8 because the old hosting offers it for free and everybody knows it.',
    keywords: ['database', 'mysql'], tags: ['architecture'], daysAgo: 300, promoted: true,
  },
  {
    key: 's2', project: 'flower-shop', memoryType: 'decision',
    title: 'Use Postgres for the shop database', subject: 'Database choice',
    summary: 'We moved to Postgres 17, because we need partial indexes and JSON queries for the bouquet options.',
    content: 'Migration done with pgloader on a Sunday night.',
    keywords: ['database', 'postgres'], tags: ['architecture'], daysAgo: 60, supersedes: 's1',
  },
  {
    key: 's3', project: 'flower-shop', memoryType: 'summary',
    title: 'Session token expiry fix', subject: 'Auth session lifetime',
    summary: 'Users were signed off in the middle of an order because the refresh token expired after 15 minutes. It now lives for 30 days and is rotated on use.',
    content: 'SESSION_TTL in auth/session.ts; the clock skew allowance is 90 seconds.',
    keywords: ['session', 'token', 'refresh', 'auth'], tags: ['bug', 'auth'], daysAgo: 40,
  },
  {
    key: 's4', project: 'flower-shop', memoryType: 'plan',
    title: 'Checkout page redesign', subject: 'Checkout',
    summary: 'One page instead of three steps, with the delivery date first. Express payment buttons go on top.',
    keywords: ['checkout', 'ui', 'payment'], tags: ['design'], daysAgo: 20, nextSteps: ['Draw the mobile layout'],
  },
  {
    key: 's5', project: 'flower-shop', memoryType: 'decision',
    title: 'Take payments with Stripe', subject: 'Payment provider',
    summary: 'Stripe handles cards, Bancontact and refunds. PayPal was left out because of its fees.',
    content: 'Webhook secret rotates every 90 days. Endpoint /api/webhooks/stripe.',
    keywords: ['stripe', 'payment', 'webhook'], tags: ['architecture'], daysAgo: 250, promoted: true,
  },
  {
    key: 's6', project: 'flower-shop', memoryType: 'summary',
    title: 'Customers were charged twice', subject: 'Duplicate Stripe webhooks',
    summary: 'Stripe sends an event again when it gets no answer within 10 seconds. Orders are now created with an idempotency key, so a repeated event changes nothing.',
    keywords: ['stripe', 'webhook', 'idempotency'], tags: ['bug', 'payment'], daysAgo: 35,
  },
  {
    key: 's7', project: 'flower-shop', memoryType: 'decision',
    title: 'Host on a VPS with Docker Compose', subject: 'Hosting',
    summary: 'Everything runs on one server with Docker Compose. Cheap and simple, we deploy over SSH.',
    keywords: ['hosting', 'docker', 'vps'], tags: ['infrastructure'], daysAgo: 280, promoted: true,
  },
  {
    key: 's8', project: 'flower-shop', memoryType: 'decision',
    title: 'Host on Fly.io', subject: 'Hosting',
    summary: 'The shop now runs on Fly.io in Amsterdam with two machines, because the single server went down on Valentine\'s day.',
    content: 'fly.toml, region ams. Scale with fly scale count 4 before holidays.',
    keywords: ['hosting', 'fly.io'], tags: ['infrastructure'], daysAgo: 100, supersedes: 's7',
  },
  {
    key: 's9', project: 'flower-shop', memoryType: 'reference',
    title: 'Busy days of the year', subject: 'Peak traffic',
    summary: 'Valentine\'s day, Mother\'s day and the week before Christmas bring ten times the normal orders.',
    keywords: ['peak', 'traffic', 'holidays'], tags: ['business'], daysAgo: 120, priority: 'high',
  },
  {
    key: 's10', project: 'flower-shop', memoryType: 'summary',
    title: 'Product photos made pages slow', subject: 'Image loading',
    summary: 'The home page sent 14 MB of photos. They are now resized to WebP and loaded when they scroll into view, which brought the largest paint from 6.1 to 1.8 seconds.',
    content: 'sharp, quality 72, widths 400/800/1600.',
    keywords: ['images', 'webp', 'performance'], tags: ['performance'], daysAgo: 70,
  },
  {
    key: 's11', project: 'flower-shop', memoryType: 'decision',
    title: 'Write prices in cents', subject: 'Money as integers',
    summary: 'All amounts are stored as whole cents, never as decimals, because totals were off by a cent with three bouquets and a discount.',
    keywords: ['money', 'rounding', 'integers'], tags: ['convention'], daysAgo: 240, promoted: true, priority: 'canonical',
  },
  {
    key: 's12', project: 'flower-shop', memoryType: 'reference',
    title: 'How to run the tests', subject: 'Test setup',
    summary: 'pnpm test runs the unit tests. The browser tests need the fake mail server: docker run mailpit, then pnpm e2e.',
    keywords: ['tests', 'e2e', 'mailpit'], tags: ['process'], daysAgo: 210,
  },
  {
    key: 's13', project: 'flower-shop', memoryType: 'summary',
    title: 'Order mails ended up in spam', subject: 'Email delivery',
    summary: 'Gmail put our confirmations in the junk folder. SPF and DKIM records were missing for the new sender domain.',
    content: 'Records are in Cloudflare. Sender is orders@ on the shop domain, sent by Postmark.',
    keywords: ['email', 'spf', 'dkim'], tags: ['bug', 'email'], daysAgo: 55,
  },
  {
    key: 's14', project: 'flower-shop', memoryType: 'decision',
    title: 'Delivery slots of two hours', subject: 'Delivery planning',
    summary: 'Customers pick a slot of two hours. Drivers asked for it, because a fixed time could not be kept in city traffic.',
    keywords: ['delivery', 'slots'], tags: ['business'], daysAgo: 130,
  },
  {
    key: 's15', project: 'flower-shop', memoryType: 'handoff',
    title: 'Coupon codes are half done', subject: 'Discount codes',
    summary: 'The table and the admin screen are ready. Applying a code in the basket is not.',
    content: 'Branch feat/coupons, file basket/apply-coupon.ts throws NotImplemented.',
    keywords: ['coupon', 'discount', 'basket'], tags: ['handoff'], daysAgo: 12, nextSteps: ['Apply the code in the basket', 'Limit a code to one use per customer'],
  },
  {
    key: 's16', project: 'flower-shop', memoryType: 'decision',
    title: 'Dutch and French only', subject: 'Languages',
    summary: 'The shop is shown in Dutch and French. English waits until tourists ask for it.',
    content: 'Strings are in locales/nl.json and locales/fr.json.',
    keywords: ['i18n', 'translation'], tags: ['business'], daysAgo: 220,
  },
  {
    key: 's17', project: 'flower-shop', memoryType: 'summary',
    title: 'Basket was empty after logging in', subject: 'Basket merge',
    summary: 'Items added before signing in were lost. The anonymous basket is now joined with the one of the account.',
    keywords: ['basket', 'login', 'anonymous'], tags: ['bug', 'auth'], daysAgo: 45,
  },
  {
    key: 's18', project: 'flower-shop', memoryType: 'reference',
    title: 'Accountant wants a monthly export', subject: 'Bookkeeping export',
    summary: 'On the first of the month a CSV with all invoices goes to the accountant, with VAT of 6% and 21% in separate columns.',
    content: 'Cron 0 6 1 * *, job export-invoices.',
    keywords: ['export', 'csv', 'vat', 'invoices'], tags: ['business'], daysAgo: 90,
  },
  {
    key: 's19', project: 'flower-shop', memoryType: 'session',
    title: 'Looked into slow search', subject: 'Product search',
    summary: 'Searching for roses took 3 seconds because of a missing index on the product names. Added a trigram index.',
    content: 'CREATE INDEX products_name_trgm ON products USING gin (name gin_trgm_ops);',
    keywords: ['search', 'index', 'slow'], tags: ['performance'], daysAgo: 58,
  },
  {
    key: 's20', project: 'flower-shop', memoryType: 'decision',
    title: 'No tracking cookies', subject: 'Privacy',
    summary: 'We count visits with Plausible and set no marketing cookies, so there is no consent banner.',
    keywords: ['privacy', 'cookies', 'analytics', 'gdpr'], tags: ['legal'], daysAgo: 230,
  },
  {
    key: 'b1', project: 'claude-code-brain', memoryType: 'reference',
    title: 'Never push without being asked', subject: 'Git habits',
    summary: 'Commit and push only on request. Work on a branch, never directly on main.',
    keywords: ['git', 'commit', 'push'], tags: ['rule'], daysAgo: 100, promoted: true, priority: 'canonical',
  },
  {
    key: 'b2', project: 'claude-code-brain', memoryType: 'reference',
    title: 'Plain English for explanations', subject: 'Writing style',
    summary: 'Short sentences, one idea at a time, and no jargon.',
    keywords: ['style', 'language'], tags: ['rule'], daysAgo: 100, priority: 'canonical',
  },
  {
    key: 'b3', project: 'claude-code-brain', memoryType: 'reference',
    title: 'Rebuild native modules after changing Node', subject: 'better-sqlite3 ABI error',
    summary: 'NODE_MODULE_VERSION mismatch means that better-sqlite3 was built for another runtime. Run pnpm rebuild better-sqlite3.',
    keywords: ['node', 'abi', 'native'], tags: ['tooling'], daysAgo: 80,
  },
  {
    key: 'b4', project: 'claude-code-brain', memoryType: 'reference',
    title: 'PowerShell eats the quotes', subject: 'Windows shell',
    summary: 'In PowerShell 5 double quotes inside arguments are lost. Put JSON in a file and pass the path.',
    keywords: ['powershell', 'quotes'], tags: ['tooling'], daysAgo: 95,
  },
  {
    key: 'b5', project: 'claude-code-brain', memoryType: 'reference',
    title: 'Show a plan before large changes', subject: 'Way of working',
    summary: 'A large change starts with a short design that somebody approves.',
    keywords: ['plan', 'approval'], tags: ['rule'], daysAgo: 60, priority: 'high',
  },
  {
    key: 'b6', project: 'claude-code-brain', memoryType: 'reference',
    title: 'Ripgrep instead of find on Windows', subject: 'Fast file search',
    summary: 'Recursive find is slow on the D: drive. Use rg --files.',
    keywords: ['ripgrep', 'search'], tags: ['tooling'], daysAgo: 75,
  },
];
