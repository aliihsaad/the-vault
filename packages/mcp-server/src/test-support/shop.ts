// ============================================================================
// Vault — Test Support
// A server with one work project, "Shop", and short ways to fill it.
// ============================================================================

import { startVaultServer, type VaultServer, type VaultServerOptions } from './vault-server.js';

export interface ShopServer extends VaultServer {
  save(title: string, extra?: Record<string, unknown>): Promise<any>;
  createDedicatedLoop(): Promise<{ loopUid: string }>;
  activateGate(): Promise<void>;
}

export async function startShopServer(options?: VaultServerOptions): Promise<ShopServer> {
  const server = await startVaultServer(options);
  await server.call('vault_create_project', {
    name: 'Shop', project_type: 'work_project', description: 'Shop for tests.', canonical_root: server.home,
  });

  async function shop(): Promise<{ project_uid: string; version: number }> {
    const { projects } = await server.call('vault_list_projects');
    return projects.find((project: { name: string }) => project.name === 'Shop');
  }

  return {
    ...server,
    save: (title, extra = {}) => server.call('vault_save_memory', {
      title, project: 'Shop', memory_type: 'session', subject: title, summary: `${title} summary`, ...extra,
    }),
    async createDedicatedLoop() {
      const { project_uid } = await shop();
      const created = await server.call('vault_create_open_loop', {
        project_uid,
        title: 'Ship checkout',
        commitment: 'Ship the new checkout.',
        deferred_reason: 'Waiting for the payment keys.',
        owner_kind: 'user',
        owner_reference: 'owner',
        immediate_next_action: 'Ask for the keys',
        trigger_kind: 'dependency',
        trigger_value: 'Keys arrive',
        current_evidence_summary: 'Built, not live.',
        closure_criteria: 'A paid test order.',
        priority: 'high',
        dedupe_key: 'checkout',
        source_context: { origin: 'test' },
        idempotency_key: 'create-checkout',
      });
      return created.loop;
    },
    async activateGate() {
      const { version } = await shop();
      await server.call('vault_transition_project_lifecycle', {
        project: 'Shop',
        next_state: 'gate_active',
        reason: 'Finish open work first.',
        evidence: [{ kind: 'read_back', reference: 'vault', description: 'Checked.' }],
        expected_version: version,
        idempotency_key: 'gate-on',
      });
    },
  };
}
