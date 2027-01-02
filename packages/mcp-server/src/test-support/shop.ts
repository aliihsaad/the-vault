// ============================================================================
// Vault — Test Support
// A server with one work project, "Shop", and short ways to fill it.
// ============================================================================

import { startVaultServer, type VaultServer, type VaultServerOptions } from './vault-server.js';

export interface ShopServer extends VaultServer {
  save(title: string, extra?: Record<string, unknown>): Promise<any>;
  /** A memory that is marked as an open loop. */
  openLoop(title: string, nextStep?: string): Promise<any>;
}

export async function startShopServer(options?: VaultServerOptions): Promise<ShopServer> {
  const server = await startVaultServer(options);
  await server.call('vault_create_project', {
    name: 'Shop', project_type: 'work_project', description: 'Shop for tests.', canonical_root: server.home,
  });

  const save: ShopServer['save'] = (title, extra = {}) => server.call('vault_save_memory', {
    title, project: 'Shop', memory_type: 'session', subject: title, summary: `${title} summary`, ...extra,
  });
  return {
    ...server,
    save,
    openLoop: (title, nextStep = 'Ship it') => save(title, { next_steps: [nextStep], open_loop: true }),
  };
}
