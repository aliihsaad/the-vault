// ============================================================================
// Vault — Authorization Tests
// Who may change a project, and that nobody can claim an approval that was never given.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getDatabase, getRawDatabase } from '../database/connection.js';
import type { ActorContext } from '../types/index.js';
import { Vault } from '../vault.js';
import {
  createAuthorizationPolicy,
  evaluateAuthorizationPolicy,
  recordExternalApprovalDecision,
} from './authorization.service.js';

describe('authorization', () => {
  let root: string;
  let vault: Vault;
  let actor: ActorContext;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-authorization-'));
    vault = new Vault(root);
    vault.initialize();
    actor = vault.userActor('desktop');
  });

  afterEach(() => {
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });

  it('evaluates owner, role, quorum, and external authorization policy fixtures', () => {
    const db = getDatabase(join(root, 'registry', 'vault.db'));
    const owner = createAuthorizationPolicy(db, {
      policyUid: 'auth_owner_fixture',
      name: 'Owner fixture',
      mode: 'owner',
      ownerActorUid: 'owner-1',
      actions: ['convert_project_type'],
    });
    expect(evaluateAuthorizationPolicy(db, owner, {
      actorUid: 'owner-1', actorKind: 'user', roles: [],
    }).authorized).toBe(true);
    expect(evaluateAuthorizationPolicy(db, owner, {
      actorUid: 'owner-2', actorKind: 'user', roles: [],
    }).authorized).toBe(false);

    const role = createAuthorizationPolicy(db, {
      policyUid: 'auth_role_fixture',
      name: 'Role fixture',
      mode: 'role',
      allowedRoles: ['reviewer'],
      actions: ['convert_project_type'],
    });
    expect(evaluateAuthorizationPolicy(db, role, {
      actorUid: 'reviewer-1', actorKind: 'user', roles: ['reviewer'],
    }).authorized).toBe(true);

    const quorum = createAuthorizationPolicy(db, {
      policyUid: 'auth_quorum_fixture',
      name: 'Quorum fixture',
      mode: 'quorum',
      allowedRoles: ['reviewer'],
      quorum: 2,
      actions: ['convert_project_type'],
    });
    const raw = getRawDatabase()!;
    raw.prepare(`
      INSERT INTO approval_requests (
        request_uid, action, target_uid, policy_uid, policy_version,
        requester_actor_uid, requester_actor_kind, scope_json, reason,
        status, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('request-quorum', 'convert_project_type', 'target', quorum.policyUid, quorum.version,
      'requester', 'user', '{}', 'Fixture', 'pending', 'request-quorum-idem', new Date().toISOString());
    for (const approver of ['reviewer-a', 'reviewer-b']) {
      raw.prepare(`
        INSERT INTO approval_records (
          approval_uid, request_uid, action, target_uid, policy_uid, policy_version,
          actor_uid, actor_kind, actor_roles_json, decision, scope_json, reason,
          idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(`approval-${approver}`, 'request-quorum', 'convert_project_type', 'target', quorum.policyUid,
        quorum.version, approver, 'user', '["reviewer"]', 'approved', '{}', 'Fixture',
        `approval-${approver}-idem`, new Date().toISOString());
    }
    expect(evaluateAuthorizationPolicy(db, quorum, {
      actorUid: 'requester', actorKind: 'user', roles: [],
    }, null, 'request-quorum', {
      action: 'convert_project_type',
      targetUid: 'target',
      scope: {},
      requireApprovedRequest: false,
    })).toMatchObject({ authorized: true, approvalsRecorded: 2 });

    const external = createAuthorizationPolicy(db, {
      policyUid: 'auth_external_fixture',
      name: 'External fixture',
      mode: 'external',
      externalProvider: 'policy-engine',
      actions: ['convert_project_type'],
    });
    expect(evaluateAuthorizationPolicy(db, external, {
      actorUid: 'external-decision',
      actorKind: 'external',
      roles: [],
      externalProvider: 'policy-engine',
      externalDecisionId: 'decision-123',
      externalApproved: true,
    }).authorized).toBe(false);
  });

  it('does not trust a caller-declared external approval without a stored decision', () => {
    const db = getDatabase(join(root, 'registry', 'vault.db'));
    const policy = createAuthorizationPolicy(db, {
      policyUid: 'auth_external_stored_only',
      name: 'Stored external decisions only',
      mode: 'external',
      externalProvider: 'policy-engine',
      actions: ['convert_project_type'],
    });

    expect(evaluateAuthorizationPolicy(db, policy, {
      actorUid: 'forged-external',
      actorKind: 'external',
      roles: [],
      externalProvider: 'policy-engine',
      externalDecisionId: 'forged-decision',
      externalApproved: true,
    }).authorized).toBe(false);
  });

  it('binds quorum approvals to request action, target, policy, status, expiry, and scope', () => {
    const db = getDatabase(join(root, 'registry', 'vault.db'));
    const raw = getRawDatabase()!;
    const policy = createAuthorizationPolicy(db, {
      policyUid: 'auth_quorum_bound',
      name: 'Bound quorum',
      mode: 'quorum',
      allowedRoles: ['reviewer'],
      quorum: 2,
      actions: ['convert_project_type'],
    });
    const future = new Date(Date.now() + 60_000).toISOString();
    const scope = JSON.stringify({ previousType: 'work_project', nextType: 'brain_context' });
    raw.prepare(`
      INSERT INTO approval_requests (
        request_uid, action, target_uid, policy_uid, policy_version,
        requester_actor_uid, requester_actor_kind, scope_json, reason,
        status, expires_at, idempotency_key, created_at, decided_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'request-bound', 'convert_project_type', 'project-a', policy.policyUid, policy.version,
      'requester', 'user', scope, 'Bound request', 'approved', future,
      'request-bound-idem', new Date().toISOString(), new Date().toISOString(),
    );
    for (const reviewer of ['reviewer-a', 'reviewer-b']) {
      raw.prepare(`
        INSERT INTO approval_records (
          approval_uid, request_uid, action, target_uid, policy_uid, policy_version,
          actor_uid, actor_kind, actor_roles_json, decision, scope_json, reason,
          idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `approval-${reviewer}`, 'request-bound', 'convert_project_type', 'project-a',
        policy.policyUid, policy.version, reviewer, 'user', '["reviewer"]', 'approved', scope,
        'Bound approval', `approval-${reviewer}-idem`, new Date().toISOString(),
      );
    }

    const evaluateBound = (targetUid: string, expectedScope: Record<string, unknown>) => (
      evaluateAuthorizationPolicy as unknown as (...args: unknown[]) => { authorized: boolean }
    )(
      db,
      policy,
      { actorUid: 'requester', actorKind: 'user', roles: [] },
      null,
      'request-bound',
      {
        action: 'convert_project_type',
        targetUid,
        scope: expectedScope,
        requireApprovedRequest: true,
      },
    );

    expect(evaluateBound('project-b', { previousType: 'work_project', nextType: 'brain_context' }).authorized).toBe(false);
    expect(evaluateBound('project-a', { previousType: 'work_project', nextType: 'other' }).authorized).toBe(false);
    expect(evaluateBound('project-a', { previousType: 'work_project', nextType: 'brain_context' }).authorized).toBe(true);
    expect(evaluateBound('project-a', {
      previousType: 'work_project',
      nextType: 'brain_context',
      optionalPersistedField: undefined,
    }).authorized).toBe(true);

    raw.prepare("UPDATE approval_requests SET expires_at = ? WHERE request_uid = 'request-bound'")
      .run(new Date(Date.now() - 60_000).toISOString());
    expect(evaluateBound('project-a', { previousType: 'work_project', nextType: 'brain_context' }).authorized).toBe(false);
  });

  it('authorizes only a trusted external decision whose persisted provider matches the policy', () => {
    const db = getDatabase(join(root, 'registry', 'vault.db'));
    const raw = getRawDatabase()!;
    const policy = createAuthorizationPolicy(db, {
      policyUid: 'auth_external_trusted',
      name: 'Trusted external provider',
      mode: 'external',
      externalProvider: 'policy-engine',
      actions: ['convert_project_type'],
    });
    const future = new Date(Date.now() + 60_000).toISOString();
    const scope = { previousType: 'work_project', nextType: 'brain_context' };
    const insertRequest = (requestUid: string) => raw.prepare(`
      INSERT INTO approval_requests (
        request_uid, action, target_uid, policy_uid, policy_version,
        requester_actor_uid, requester_actor_kind, scope_json, reason,
        status, expires_at, idempotency_key, created_at, decided_at
      ) VALUES (?, 'convert_project_type', 'project-ext', ?, ?, 'requester', 'user', ?, 'External request', 'approved', ?, ?, ?, ?)
    `).run(requestUid, policy.policyUid, policy.version, JSON.stringify(scope), future,
      `${requestUid}-idem`, new Date().toISOString(), new Date().toISOString());
    insertRequest('req-ext');

    // A mismatched provider is refused at the trusted ingestion boundary.
    expect(() => recordExternalApprovalDecision(db, {
      approvalUid: 'appr-ext-wrong',
      requestUid: 'req-ext',
      action: 'convert_project_type',
      targetUid: 'project-ext',
      policyUid: policy.policyUid,
      externalProvider: 'impostor-engine',
      externalDecisionId: 'decision-wrong',
      scope,
      reason: 'Provider does not match the policy.',
      idempotencyKey: 'appr-ext-wrong-idem',
    })).toThrow(/provider/i);

    expect(() => recordExternalApprovalDecision(db, {
      approvalUid: 'appr-ext-wrong-scope',
      requestUid: 'req-ext',
      action: 'convert_project_type',
      targetUid: 'project-ext',
      policyUid: policy.policyUid,
      externalProvider: 'policy-engine',
      externalDecisionId: 'decision-wrong-scope',
      scope: { previousType: 'work_project', nextType: 'other' },
      reason: 'Scope does not match the request.',
      idempotencyKey: 'appr-ext-wrong-scope-idem',
    })).toThrow(/scope/i);

    // The correct provider ingests a bound, persisted decision.
    recordExternalApprovalDecision(db, {
      approvalUid: 'appr-ext-ok',
      requestUid: 'req-ext',
      action: 'convert_project_type',
      targetUid: 'project-ext',
      policyUid: policy.policyUid,
      externalProvider: 'policy-engine',
      externalDecisionId: 'decision-ok',
      scope,
      reason: 'Trusted external approval.',
      idempotencyKey: 'appr-ext-ok-idem',
    });

    const evaluate = (targetUid: string, requestUid: string) => (
      evaluateAuthorizationPolicy as unknown as (...args: unknown[]) => { authorized: boolean }
    )(
      db,
      policy,
      { actorUid: 'requester', actorKind: 'external', roles: [] },
      null,
      requestUid,
      { action: 'convert_project_type', targetUid, scope, requireApprovedRequest: true },
    );
    expect(evaluate('project-ext', 'req-ext').authorized).toBe(true);
    expect(evaluate('project-other', 'req-ext').authorized).toBe(false);

    // A raw record persisted with a mismatched provider must not authorize, proving
    // the evaluator binds the stored provider to the policy — not just ingestion.
    insertRequest('req-ext-mismatch');
    raw.prepare(`
      INSERT INTO approval_records (
        approval_uid, request_uid, action, target_uid, policy_uid, policy_version,
        actor_uid, actor_kind, actor_roles_json, decision, scope_json, reason,
        external_decision_id, external_provider, idempotency_key, created_at
      ) VALUES ('appr-ext-mismatch', 'req-ext-mismatch', 'convert_project_type', 'project-ext', ?, ?, 'external:impostor-engine', 'external', '[]', 'approved', ?, 'Mismatched provider', 'decision-mismatch', 'impostor-engine', 'appr-ext-mismatch-idem', ?)
    `).run(policy.policyUid, policy.version, JSON.stringify(scope), new Date().toISOString());
    expect(evaluate('project-ext', 'req-ext-mismatch').authorized).toBe(false);
  });

  it('uses one provider-bound external record as the only permission to convert a project', () => {
    const project = createWorkProject('External permission');
    const db = getDatabase(join(root, 'registry', 'vault.db'));
    const raw = getRawDatabase()!;
    const policy = createAuthorizationPolicy(db, {
      policyUid: 'auth_external_conversion',
      name: 'External permission',
      mode: 'external',
      externalProvider: 'policy-engine',
      actions: ['convert_project_type'],
    });
    raw.prepare('UPDATE projects SET authorization_policy_id = ? WHERE project_uid = ?')
      .run(policy.policyUid, project.projectUid);

    const scope = {
      previousType: 'work_project',
      nextType: 'brain_context',
    };
    const requestUid = 'req-external-conversion';
    const future = new Date(Date.now() + 60_000).toISOString();
    raw.prepare(`
      INSERT INTO approval_requests (
        request_uid, action, target_uid, policy_uid, policy_version,
        requester_actor_uid, requester_actor_kind, scope_json, reason,
        status, expires_at, idempotency_key, created_at, decided_at
      ) VALUES (?, 'convert_project_type', ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, NULL)
    `).run(
      requestUid,
      project.projectUid,
      policy.policyUid,
      policy.version,
      actor.actorUid,
      actor.actorKind,
      JSON.stringify(scope),
      'Ask the provider.',
      future,
      'req-external-conversion-idem',
      new Date().toISOString(),
    );

    vault.recordExternalApprovalDecision({
      approvalUid: 'appr-external-conversion',
      requestUid,
      action: 'convert_project_type',
      targetUid: project.projectUid!,
      policyUid: policy.policyUid,
      externalProvider: 'policy-engine',
      externalDecisionId: 'decision-external-conversion',
      scope,
      reason: 'Trusted external policy engine approved it.',
      idempotencyKey: 'appr-external-conversion-idem',
    });
    const converted = vault.convertProjectType({
      project: project.projectUid!,
      targetType: 'brain_context',
      config: { memoryPurpose: 'Reference only.' },
      reason: 'Apply the decision of the provider.',
      actor,
      expectedVersion: project.version,
      idempotencyKey: 'external-conversion',
      authorizationRequestUid: requestUid,
    });
    expect(converted.project.projectType).toBe('brain_context');

    const approvals = raw.prepare(`
      SELECT actor_uid, actor_kind, external_provider, external_decision_id
      FROM approval_records WHERE request_uid = ?
    `).all(requestUid);
    expect(approvals).toEqual([{
      actor_uid: 'external:policy-engine',
      actor_kind: 'external',
      external_provider: 'policy-engine',
      external_decision_id: 'decision-external-conversion',
    }]);
  });

  function createWorkProject(name: string) {
    return vault.createProject({
      name,
      projectType: 'work_project',
      description: `${name} description`,
      canonicalRoot: root,
    });
  }
});
