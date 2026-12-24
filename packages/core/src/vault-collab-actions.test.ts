import { describe, expect, it } from 'vitest';

import {
  approveVaultCollabLaunchRequest,
  buildVaultCollabLaunchCommand,
  buildVaultCollabActionInvocation,
  buildVaultCollabDashboardSessionInvocation,
  buildVaultCollabHandoffActionsInvocation,
  executeVaultCollabAction,
  executeVaultCollabDashboardSessionRegistration,
  executeVaultCollabHandoffActions,
  redactVaultCollabActionInvocation,
} from './services/vault-collab-actions.service.js';
import { VAULT_COLLAB_PACKAGE_SPEC } from './services/vault-collab-runtime.service.js';
import type { VaultCollabLaunchRequestSnapshot, VaultCollabRuntimeConfig } from './types/vault-collab.js';

const config: VaultCollabRuntimeConfig = {
  runtimeMode: 'localSource',
  managedRuntimePath: 'C:\\Vault\\extensions\\vault-collab\\runtime',
  localSourceCheckoutPath: 'C:\\Users\\Mini\\Desktop\\Projects\\vault-collab',
  customCliPath: null,
  databasePath: 'C:\\Users\\Mini\\Desktop\\Projects\\vault-collab\\vault-collab.db',
};

const actor = {
  sessionUid: 'vc_sess_dashboard',
  sessionToken: 'dashboard-secret-token',
};

function makeLaunchRequest(
  overrides: Partial<VaultCollabLaunchRequestSnapshot> = {},
): VaultCollabLaunchRequestSnapshot {
  return {
    launchRequestUid: 'vc_launch_123',
    provider: 'codex',
    model: 'gpt-5-codex',
    effortLevel: 'medium',
    project: 'the-vault',
    workspacePath: 'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
    role: 'implementation-worker',
    initialInstructions: 'Implement the launch task. sessionToken: super-secret-token',
    permissionMode: 'workspace-write',
    commandPreview: null,
    requestedCapabilities: ['vault_collab', 'attention_receiver'],
    approvalPolicyVersion: null,
    approvalSnapshot: null,
    status: 'approved',
    statusDetail: null,
    requestedBySessionUid: 'vc_sess_requester',
    approvedBySessionUid: 'vc_sess_dashboard',
    rejectedBySessionUid: null,
    brokerSessionUid: null,
    launchedSessionUid: null,
    metadata: {},
    createdAt: '2026-05-31T09:00:00.000Z',
    updatedAt: '2026-05-31T09:01:00.000Z',
    approvedAt: '2026-05-31T09:01:00.000Z',
    rejectedAt: null,
    startedAt: null,
    completedAt: null,
    ...overrides,
  };
}

describe('Vault Collab dashboard action invocation', () => {
  it('runs the pinned Vault Collab version in managed mode', () => {
    const invocation = buildVaultCollabHandoffActionsInvocation({ ...config, runtimeMode: 'managed' }, actor, 'vc_handoff_1');
    expect(invocation.command).toBe('npm');
    expect(invocation.args.slice(0, 6)).toEqual(['exec', '--yes', '--package', VAULT_COLLAB_PACKAGE_SPEC, '--', 'vault-collab']);
  });

  it('builds token-free Codex launch commands with workspace and role context', () => {
    const launchCommand = buildVaultCollabLaunchCommand(makeLaunchRequest());

    expect(launchCommand.provider).toBe('codex');
    expect(launchCommand.role).toBe('implementation-worker');
    expect(launchCommand.workspacePath).toBe('C:\\Users\\Mini\\Desktop\\Projects\\the-vault');
    expect(launchCommand.command).toBe('codex');
    expect(launchCommand.args).toEqual(expect.arrayContaining([
      '--no-alt-screen',
      '-C',
      'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
    ]));
    expect(launchCommand.display).toContain('codex');
    expect(launchCommand.display).toContain('C:\\Users\\Mini\\Desktop\\Projects\\the-vault');
    expect(launchCommand.display).toContain('implementation-worker');
    expect(JSON.stringify(launchCommand)).not.toContain('super-secret-token');
  });

  it('separates Claude Code add-dir values from the initial prompt', () => {
    const launchCommand = buildVaultCollabLaunchCommand(makeLaunchRequest({
      provider: 'claude-code',
      model: 'claude-code',
      role: 'explorer',
    }));

    expect(launchCommand.provider).toBe('claude-code');
    expect(launchCommand.command).toBe('claude');
    expect(launchCommand.args.slice(0, 3)).toEqual([
      '--add-dir',
      'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
      '--',
    ]);
    expect(launchCommand.args[3]).toContain('Launch request UID: vc_launch_123');
    expect(launchCommand.args[3]).toContain('Role: explorer');
    expect(launchCommand.display).toContain('claude --add-dir');
    expect(launchCommand.display).toContain(' -- ');
  });

  it('builds a generic launch command for unknown providers instead of throwing', () => {
    const launchCommand = buildVaultCollabLaunchCommand(makeLaunchRequest({
      provider: 'again-provider' as VaultCollabLaunchRequestSnapshot['provider'],
      role: null,
    }));

    expect(launchCommand.provider).toBe('again-provider');
    expect(launchCommand.role).toBe('worker');
    expect(launchCommand.command).toBe('again-provider');
    expect(launchCommand.display).toContain('again-provider');
    expect(launchCommand.display).toContain('worker');
  });

  it('approves launch requests and returns a command without broker lifecycle actions', async () => {
    const invocations: string[][] = [];

    const result = await approveVaultCollabLaunchRequest(
      config,
      actor,
      makeLaunchRequest({ status: 'requested' }),
      async (invocation) => {
        invocations.push(invocation.args);
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            launchRequestUid: 'vc_launch_123',
            status: 'approved',
          }),
          stderr: '',
        };
      },
    );

    expect(result.ok).toBe(true);
    expect(result.launchCommand?.command).toBe('codex');
    expect(result.launchCommand?.display).toContain('implementation-worker');
    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toEqual(expect.arrayContaining([
      'launch-approve',
      '--launch-request-uid',
      'vc_launch_123',
      '--session-token',
      'dashboard-secret-token',
    ]));
    expect(invocations[0]).not.toContain('launch-mark-launching');
  });

  it('builds launch-create commands for dashboard agent requests', () => {
    const invocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'launch',
      action: 'request',
      provider: 'codex',
      model: 'gpt-5-codex',
      effortLevel: 'medium',
      project: 'the-vault',
      workspacePath: 'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
      role: 'implementation-worker',
      initialInstructions: 'Add focused dashboard polish.',
      permissionMode: 'workspace-write',
      requestedCapabilities: ['vault_collab', 'code_editing'],
      approvalPolicyVersion: 'dashboard-request-agent-v1',
      metadata: { source: 'dashboard' },
    } as any);

    expect(invocation.args).toEqual(expect.arrayContaining([
      'launch-create',
      '--db',
      config.databasePath,
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--provider',
      'codex',
      '--model',
      'gpt-5-codex',
      '--effort-level',
      'medium',
      '--project',
      'the-vault',
      '--workspace-path',
      'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
      '--role',
      'implementation-worker',
      '--initial-instructions',
      'Add focused dashboard polish.',
      '--permission-mode',
      'workspace-write',
      '--requested-capability',
      'vault_collab',
      '--requested-capability',
      'code_editing',
      '--approval-policy-version',
      'dashboard-request-agent-v1',
      '--metadata',
      'source=dashboard',
    ]));

    expect(JSON.stringify(redactVaultCollabActionInvocation(invocation))).not.toContain('dashboard-secret-token');
  });

  it('builds token-owned handoff action commands without exposing the token in display output', () => {
    const invocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'handoff',
      action: 'update',
      handoffUid: 'vc_handoff_123',
      status: 'blocked',
      progressNote: 'Waiting on localhost verification.',
    });

    expect(invocation.command).toBe('node');
    expect(invocation.args).toContain('dashboard-secret-token');
    expect(invocation.args).toEqual(expect.arrayContaining([
      'update',
      '--db',
      config.databasePath,
      '--handoff-uid',
      'vc_handoff_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--status',
      'blocked',
      '--progress-note',
      'Waiting on localhost verification.',
    ]));

    const redacted = redactVaultCollabActionInvocation(invocation);

    expect(JSON.stringify(redacted)).not.toContain('dashboard-secret-token');
    expect(redacted.args).toContain('[redacted]');
  });

  it('executes actions through a runner and redacts token-bearing invocation details', async () => {
    const result = await executeVaultCollabAction(
      config,
      actor,
      {
        kind: 'handoff',
        action: 'resolve',
        handoffUid: 'vc_handoff_123',
        summary: 'Resolved from dashboard.',
      },
      async (invocation) => ({
        exitCode: 0,
        stdout: JSON.stringify({
          handoffUid: 'vc_handoff_123',
          status: 'resolved',
          receivedToken: invocation.args.includes('dashboard-secret-token'),
        }),
        stderr: '',
      }),
    );

    expect(result.ok).toBe(true);
    expect(result.data).toEqual({
      handoffUid: 'vc_handoff_123',
      status: 'resolved',
      receivedToken: true,
    });
    expect(result.error).toBeNull();
    expect(JSON.stringify(result.invocation)).not.toContain('dashboard-secret-token');
  });

  it('registers a dashboard-owned session for renderer-safe actions', async () => {
    const invocation = buildVaultCollabDashboardSessionInvocation(config, {
      project: 'the-vault',
      workspacePath: 'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
    });

    expect(invocation.args).toEqual(expect.arrayContaining([
      'register',
      '--db',
      config.databasePath,
      '--display-name',
      'The Vault dashboard',
      '--client-type',
      'other',
      '--project',
      'the-vault',
      '--workspace-path',
      'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
      '--capability',
      'dashboardActions=true',
      '--capability',
      'launchApproval=true',
      '--capability',
      'launchRequests=true',
      '--capability',
      'launchBroker=true',
      '--capability',
      'sessionAdmin=true',
    ]));

    const result = await executeVaultCollabDashboardSessionRegistration(
      config,
      {
        project: 'the-vault',
        workspacePath: 'C:\\Users\\Mini\\Desktop\\Projects\\the-vault',
      },
      async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          sessionUid: 'vc_sess_dashboard',
          sessionToken: 'new-dashboard-token',
        }),
        stderr: '',
      }),
    );

    expect(result.actor).toEqual({
      sessionUid: 'vc_sess_dashboard',
      sessionToken: 'new-dashboard-token',
    });
    expect(JSON.stringify(result.publicResult)).not.toContain('new-dashboard-token');
  });

  it('builds handoff-linked discussion thread creation commands', () => {
    const invocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'discussion',
      action: 'create_thread',
      handoffUid: 'vc_handoff_123',
      project: 'the-vault',
      title: 'Dashboard reply',
    });

    expect(invocation.args).toEqual(expect.arrayContaining([
      'discussion-create',
      '--db',
      config.databasePath,
      '--handoff-uid',
      'vc_handoff_123',
      '--project',
      'the-vault',
      '--title',
      'Dashboard reply',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
    ]));
  });

  it('fetches token-safe handoff affordances from the package API', async () => {
    const invocation = buildVaultCollabHandoffActionsInvocation(config, actor, 'vc_handoff_123');

    expect(invocation.args).toEqual(expect.arrayContaining([
      'handoff-actions',
      '--db',
      config.databasePath,
      '--handoff-uid',
      'vc_handoff_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
    ]));

    const result = await executeVaultCollabHandoffActions(config, actor, 'vc_handoff_123', async () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        handoff: { handoffUid: 'vc_handoff_123' },
        actingSessionUid: 'vc_sess_dashboard',
        actions: [
          {
            kind: 'claim',
            enabled: true,
            reason: 'Handoff is available.',
            toolName: 'vault_collab_claim_handoff',
            requiredCapability: null,
            requiresOwnerToken: true,
            requiresProgressNote: false,
            requiresQuestion: false,
            requiresReason: false,
            requiresSummary: false,
            requiresEvidenceVaultMemoryUid: false,
          },
        ],
      }),
      stderr: '',
    }));

    expect(result.ok).toBe(true);
    expect(result.data?.actions[0]).toEqual(expect.objectContaining({
      kind: 'claim',
      enabled: true,
    }));
    expect(JSON.stringify(result.invocation)).not.toContain('dashboard-secret-token');
  });

  it('builds session roster admin commands and redacts actor tokens', () => {
    const closeInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'session',
      action: 'close',
      targetSessionUid: 'vc_sess_stale',
      reason: 'Stale dashboard cleanup.',
    });

    expect(closeInvocation.args).toEqual(expect.arrayContaining([
      'session-close',
      '--db',
      config.databasePath,
      '--target-session-uid',
      'vc_sess_stale',
      '--actor-session-uid',
      'vc_sess_dashboard',
      '--actor-session-token',
      'dashboard-secret-token',
      '--reason',
      'Stale dashboard cleanup.',
    ]));

    const redactedClose = redactVaultCollabActionInvocation(closeInvocation);
    expect(JSON.stringify(redactedClose)).not.toContain('dashboard-secret-token');
    expect(redactedClose.args).toContain('[redacted]');

    const cleanupInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'session',
      action: 'cleanup',
    });

    expect(cleanupInvocation.args).toEqual(expect.arrayContaining([
      'session-cleanup',
      '--db',
      config.databasePath,
      '--actor-session-uid',
      'vc_sess_dashboard',
      '--actor-session-token',
      'dashboard-secret-token',
    ]));

    const redactedCleanup = redactVaultCollabActionInvocation(cleanupInvocation);
    expect(JSON.stringify(redactedCleanup)).not.toContain('dashboard-secret-token');
    expect(redactedCleanup.args).toContain('[redacted]');

    const renameInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'session',
      action: 'rename',
      sessionUid: 'vc_sess_dashboard',
      displayName: 'The Vault dashboard - local',
    });

    expect(renameInvocation.args).toEqual(expect.arrayContaining([
      'session-rename',
      '--db',
      config.databasePath,
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--display-name',
      'The Vault dashboard - local',
    ]));
  });

  it('builds handoff attention and recovery commands from action affordances', () => {
    const confirmationInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'handoff',
      action: 'request_user_confirmation',
      handoffUid: 'vc_handoff_123',
      question: 'Can I run the desktop smoke test?',
    });

    expect(confirmationInvocation.args).toEqual(expect.arrayContaining([
      'user-confirmation-request',
      '--db',
      config.databasePath,
      '--handoff-uid',
      'vc_handoff_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--question',
      'Can I run the desktop smoke test?',
    ]));

    const permissionInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'handoff',
      action: 'request_handoff_permission',
      handoffUid: 'vc_handoff_123',
      question: 'Approve cleanup of stale dashboard rows?',
    });

    expect(permissionInvocation.args).toEqual(expect.arrayContaining([
      'handoff-permission-request',
      '--db',
      config.databasePath,
      '--handoff-uid',
      'vc_handoff_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--question',
      'Approve cleanup of stale dashboard rows?',
    ]));

    const recoverInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'handoff',
      action: 'recover',
      handoffUid: 'vc_handoff_123',
      reason: 'Claim owner session is closed.',
      summary: 'Resolved after dashboard verification.',
      evidenceVaultMemoryUid: 'vm_evidence_123',
    });

    expect(recoverInvocation.args).toEqual(expect.arrayContaining([
      'recover',
      '--db',
      config.databasePath,
      '--handoff-uid',
      'vc_handoff_123',
      '--actor-session-uid',
      'vc_sess_dashboard',
      '--actor-session-token',
      'dashboard-secret-token',
      '--reason',
      'Claim owner session is closed.',
      '--summary',
      'Resolved after dashboard verification.',
      '--evidence-vault-memory-uid',
      'vm_evidence_123',
    ]));

    const redacted = redactVaultCollabActionInvocation(recoverInvocation);
    expect(JSON.stringify(redacted)).not.toContain('dashboard-secret-token');
  });

  it('builds ping commands without implying wake delivery', async () => {
    const invocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'session',
      action: 'ping',
      targetSessionUid: 'vc_sess_manual',
      message: 'Please check the dashboard QA handoff.',
    });

    expect(invocation.args).toEqual(expect.arrayContaining([
      'ping-session',
      '--db',
      config.databasePath,
      '--target-session-uid',
      'vc_sess_manual',
      '--actor-session-uid',
      'vc_sess_dashboard',
      '--message',
      'Please check the dashboard QA handoff.',
    ]));
    expect(invocation.args).not.toContain('dashboard-secret-token');

    const result = await executeVaultCollabAction(
      config,
      actor,
      {
        kind: 'session',
        action: 'ping',
        targetSessionUid: 'vc_sess_manual',
      },
      async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          targetSession: { sessionUid: 'vc_sess_manual' },
          delivery: {
            mode: 'manual_poll',
            wakeable: false,
            delivered: false,
            nextStep: 'Target session must poll attention manually or run a watcher.',
          },
        }),
        stderr: '',
      }),
    );

    expect(result.ok).toBe(true);
    expect(result.data).toEqual(expect.objectContaining({
      delivery: expect.objectContaining({
        mode: 'manual_poll',
        wakeable: false,
        nextStep: 'Target session must poll attention manually or run a watcher.',
      }),
    }));
  });

  it('builds launch broker lifecycle commands and redacts owner tokens', () => {
    const launchingInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'launch',
      action: 'mark_launching',
      launchRequestUid: 'vc_launch_123',
      detail: 'Broker accepted request.',
    });

    expect(launchingInvocation.args).toEqual(expect.arrayContaining([
      'launch-mark-launching',
      '--db',
      config.databasePath,
      '--launch-request-uid',
      'vc_launch_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--detail',
      'Broker accepted request.',
    ]));

    const runningInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'launch',
      action: 'mark_running',
      launchRequestUid: 'vc_launch_123',
      launchedSessionUid: 'vc_sess_launched',
      detail: 'Launched session registered.',
    });

    expect(runningInvocation.args).toEqual(expect.arrayContaining([
      'launch-mark-running',
      '--db',
      config.databasePath,
      '--launch-request-uid',
      'vc_launch_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--launched-session-uid',
      'vc_sess_launched',
      '--detail',
      'Launched session registered.',
    ]));

    const stopInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'launch',
      action: 'stop',
      launchRequestUid: 'vc_launch_123',
      detail: 'Managed worker stopped from dashboard.',
      exitCode: 0,
    });

    expect(stopInvocation.args).toEqual(expect.arrayContaining([
      'launch-stop',
      '--db',
      config.databasePath,
      '--launch-request-uid',
      'vc_launch_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--detail',
      'Managed worker stopped from dashboard.',
      '--exit-code',
      '0',
    ]));

    const failInvocation = buildVaultCollabActionInvocation(config, actor, {
      kind: 'launch',
      action: 'fail',
      launchRequestUid: 'vc_launch_123',
      reason: 'Codex executable was not found.',
    });

    expect(failInvocation.args).toEqual(expect.arrayContaining([
      'launch-fail',
      '--db',
      config.databasePath,
      '--launch-request-uid',
      'vc_launch_123',
      '--session-uid',
      'vc_sess_dashboard',
      '--session-token',
      'dashboard-secret-token',
      '--reason',
      'Codex executable was not found.',
    ]));
    expect(JSON.stringify(redactVaultCollabActionInvocation(runningInvocation))).not.toContain('dashboard-secret-token');
    expect(JSON.stringify(redactVaultCollabActionInvocation(stopInvocation))).not.toContain('dashboard-secret-token');
  });
});
