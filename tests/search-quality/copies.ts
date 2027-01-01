// ============================================================================
// Vault — Question Set: The Copies
// 15 of the test memories, saved a second time by someone who didn't know that
// they are there: nearly the same, half reworded, and in quite other words.
// ============================================================================

export interface TestCopy {
  /** The key of the memory that says the same. */
  of: string;
  title: string;
  subject: string;
  summary: string;
}

export const COPIES: Record<'near' | 'reworded' | 'otherWords', TestCopy[]> = {
  near: [
    {
      of: 'v3', title: 'Registry is backed up daily', subject: 'Database backups',
      summary: 'The desktop app and the MCP server back up the registry database once a day to backups/auto, check the copy, and keep the newest 7 plus one per week for 4 weeks.',
    },
    {
      of: 's3', title: 'Session token expiry fixed', subject: 'Auth session',
      summary: 'Users were signed off in the middle of an order because the refresh token expired after 15 minutes. It now lives for 30 days.',
    },
    {
      of: 's11', title: 'Prices are stored in cents', subject: 'Money',
      summary: 'All amounts are stored as whole cents, never as decimals, because totals were off by a cent.',
    },
    {
      of: 'v23', title: 'Secret files stay out of graphs', subject: 'Graphify exclusions',
      summary: 'Graph builds exclude credential files such as credentials.json, *.pem, *.key and .npmrc. A .graphifyignore file excludes extra paths.',
    },
    {
      of: 's16', title: 'Shop languages', subject: 'Languages',
      summary: 'The shop is shown in Dutch and French only. English waits until tourists ask for it.',
    },
  ],
  reworded: [
    {
      of: 'v1', title: 'Slow start on Windows solved', subject: 'MCP startup timeout',
      summary: 'Claude Code gave up after 30 seconds, because Vault hashed thousands of files at each start before it answered.',
    },
    {
      of: 's6', title: 'Double charges with Stripe', subject: 'Stripe webhooks',
      summary: 'Some customers paid twice, since Stripe repeats an event when our server answers too late. An idempotency key on the order solves it.',
    },
    {
      of: 's10', title: 'Home page images resized', subject: 'Image performance',
      summary: 'Photos are served as WebP in three sizes and load lazily, so the page is no longer 14 MB.',
    },
    {
      of: 'v8', title: 'App no longer freezes during graph builds', subject: 'Graphify and the UI',
      summary: 'Reading every project file in the main process blocked the window. Now only names, sizes and dates are compared.',
    },
    {
      of: 's13', title: 'Confirmation mails landed in the junk folder', subject: 'Email delivery',
      summary: 'The sender domain had no SPF and DKIM records, so Gmail did not trust our mail.',
    },
  ],
  otherWords: [
    {
      of: 's17', title: 'Cart lost at login', subject: 'Shopping cart',
      summary: 'What visitors picked vanished once they signed in. Both carts are combined now.',
    },
    {
      of: 's20', title: 'No consent popup needed', subject: 'GDPR',
      summary: 'Plausible does the statistics without cookies, so we do not have to ask visitors for permission.',
    },
    {
      of: 'v13', title: 'Agents cannot confirm their own requests', subject: 'Permissions',
      summary: 'A person has to say yes before something is removed for good or projects are combined.',
    },
    {
      of: 's14', title: 'Time windows for couriers', subject: 'Shipping',
      summary: 'People choose a window of two hours, because traffic makes an exact moment impossible.',
    },
    {
      of: 'b1', title: 'Ask before git push', subject: 'Version control',
      summary: 'Nothing goes to the remote unless someone says so.',
    },
  ],
};
