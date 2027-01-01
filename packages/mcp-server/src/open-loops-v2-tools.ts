import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ACTOR_KINDS,
  EVIDENCE_KINDS,
  LOOP_OUTCOMES,
  LOOP_PRIORITIES,
  LOOP_STATES,
  LOOP_TRIGGER_KINDS,
  PROJECT_TYPES,
  PROJECT_LIFECYCLE_STATES,
  WORK_INTENTS,
  OpenLoopServiceError,
  type ActorContext,
  type Vault,
} from '@the-vault/core';
import { clientName } from './actor.js';
import { PROJECT_TYPE_FIELDS } from './project-admission.js';
import { askAboutBypass, askAboutConversion, askAboutGate, askAboutSnooze } from './questions.js';
import { describeError } from './tool-errors.js';
import { actOrAsk, askForDecision, notDone, waitingForUser, type Session, type ToolReply } from './user-decision.js';

const FROM_A_CLIENT_THAT_CAN = 'They can do it from a client that shows questions, such as Claude Code or Codex.';

export function registerOpenLoopsV2McpTools(server: McpServer, vault: Vault): void {
  const agent = () => vault.agentActor(clientName(server));
  server.tool(
    'vault_create_project',
    `Create a new project, after the user agreed to it. ${PROJECT_TYPE_FIELDS}`,
    {
      name: z.string().min(1).max(100),
      project_type: z.enum(PROJECT_TYPES).refine((value) => value !== 'unclassified'),
      description: z.string().max(5000).optional(),
      canonical_root: z.string().max(2000).optional(),
      repository_url: z.string().max(2000).optional(),
      default_branch: z.string().max(200).optional(),
      owner_actor_uid: z.string().max(200).optional(),
      owner_role: z.string().max(100).optional(),
      memory_purpose: z.string().max(5000).optional(),
      authorization_policy_id: z.string().max(200).optional(),
      evidence_policy_id: z.string().max(200).optional(),
      type_config: z.record(z.string(), z.unknown()).optional(),
    },
    async (args) => toolResult(() => vault.createProject({
      name: args.name,
      projectType: args.project_type as 'work_project' | 'brain_context',
      description: args.description,
      canonicalRoot: args.canonical_root,
      repositoryUrl: args.repository_url,
      defaultBranch: args.default_branch,
      ownerActorUid: args.owner_actor_uid,
      ownerRole: args.owner_role,
      memoryPurpose: args.memory_purpose,
      authorizationPolicyId: args.authorization_policy_id,
      evidencePolicyId: args.evidence_policy_id,
      typeConfig: args.type_config,
    })),
  );

  server.tool(
    'vault_transition_project_lifecycle',
    'Change a project\'s lifecycle state. gate_active turns its gate on, which needs evidence and no open next steps. Leaving gate_active turns it off: Vault asks the user itself before that.',
    {
      project: z.string().min(1).max(200),
      next_state: z.enum(PROJECT_LIFECYCLE_STATES),
      reason: z.string().min(1).max(2000),
      evidence: z.array(z.object({
        kind: z.enum(EVIDENCE_KINDS),
        reference: z.string().min(1).max(4000),
        description: z.string().min(1).max(2000),
        immutable_hash: z.string().min(8).max(256).optional(),
      })).max(50).optional(),
      expected_version: z.number().int().min(0),
      idempotency_key: z.string().min(1).max(200),
      authorization_request_uid: z.string().max(200).optional(),
    },
    async (args, call) => replyOrResult(() => actOrAsk({ server, vault, call }, (actor) => vault.transitionProjectLifecycle({
      project: args.project,
      nextState: args.next_state,
      reason: args.reason,
      evidence: args.evidence?.map((item) => ({
        kind: item.kind,
        reference: item.reference,
        description: item.description,
        immutableHash: item.immutable_hash,
      })),
      actor,
      expectedVersion: args.expected_version,
      idempotencyKey: args.idempotency_key,
      authorizationRequestUid: args.authorization_request_uid,
    }), {
      question: () => {
        const project = vault.getProject(args.project)!;
        const { blockers } = vault.previewGateBypass(project.projectUid!);
        return {
          ...askAboutGate({ project: project.name, blockers, reason: args.reason, askedBy: clientName(server) }),
          fingerprint: String(project.version),
        };
      },
      unchanged: 'The gate is still on.',
      elsewhere: FROM_A_CLIENT_THAT_CAN,
    })),
  );

  server.tool(
    'vault_create_open_loop',
    'Create a dedicated loop: a commitment that needs evidence to close and holds the project gate. Use it when the user asks for one or when the project gate is active; otherwise next_steps on a memory are enough. Work projects only.',
    {
      project_uid: z.string().min(1).max(200),
      title: z.string().min(1).max(200),
      commitment: z.string().min(1).max(5000),
      deferred_reason: z.string().min(1).max(2000),
      owner_kind: z.enum(ACTOR_KINDS),
      owner_reference: z.string().min(1).max(200),
      immediate_next_action: z.string().min(1).max(2000),
      trigger_kind: z.enum(LOOP_TRIGGER_KINDS),
      trigger_value: z.string().min(1).max(2000),
      current_evidence_summary: z.string().min(1).max(5000),
      closure_criteria: z.string().min(1).max(5000),
      priority: z.enum(LOOP_PRIORITIES),
      dedupe_key: z.string().min(1).max(300),
      source_memory_uid: z.string().max(200).optional(),
      source_task_uid: z.string().max(200).optional(),
      source_session_uid: z.string().max(200).optional(),
      source_handoff_uid: z.string().max(200).optional(),
      external_reference: z.string().max(2000).optional(),
      source_context: z.record(z.string(), z.unknown()),
      authorization_request_uid: z.string().max(200).optional(),
      idempotency_key: z.string().min(1).max(200),
      correlation_uid: z.string().max(200).optional(),
    },
    async (args) => toolResult(() => vault.createOpenLoop({
      projectUid: args.project_uid,
      title: args.title,
      commitment: args.commitment,
      deferredReason: args.deferred_reason,
      ownerKind: args.owner_kind,
      ownerReference: args.owner_reference,
      immediateNextAction: args.immediate_next_action,
      triggerKind: args.trigger_kind,
      triggerValue: args.trigger_value,
      currentEvidenceSummary: args.current_evidence_summary,
      closureCriteria: args.closure_criteria,
      priority: args.priority,
      dedupeKey: args.dedupe_key,
      sourceMemoryUid: args.source_memory_uid,
      sourceTaskUid: args.source_task_uid,
      sourceSessionUid: args.source_session_uid,
      sourceHandoffUid: args.source_handoff_uid,
      externalReference: args.external_reference,
      sourceContext: args.source_context,
      creatingActor: agent(),
      authorizationRequestUid: args.authorization_request_uid,
      idempotencyKey: args.idempotency_key,
      correlationUid: args.correlation_uid,
    })),
  );

  server.tool(
    'vault_get_open_loop',
    'Read one dedicated loop with its evidence, state and version.',
    { loop_uid: z.string().min(1).max(200) },
    async (args) => toolResult(() => ({ source: 'dedicated_open_loops', item: vault.getDedicatedOpenLoop(args.loop_uid) })),
  );

  server.tool(
    'vault_list_dedicated_open_loops',
    'List dedicated loops only, with their full records, by state and also resolved ones. vault_list_open_loops lists both kinds of open loops.',
    {
      project_uid: z.string().max(200).optional(),
      states: z.array(z.enum(LOOP_STATES)).max(20).optional(),
      include_resolved: z.boolean().optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      offset: z.number().int().min(0).optional(),
    },
    async (args) => toolResult(() => vault.listDedicatedOpenLoops({
      projectUid: args.project_uid,
      states: args.states,
      includeResolved: args.include_resolved,
      limit: args.limit,
      offset: args.offset,
    })),
  );

  server.tool(
    'vault_count_dedicated_open_loops',
    'Count dedicated loops only, by state and also resolved ones. vault_count_open_loops counts both kinds of open loops.',
    {
      project_uid: z.string().max(200).optional(),
      states: z.array(z.enum(LOOP_STATES)).max(20).optional(),
      include_resolved: z.boolean().optional(),
      by_project: z.boolean().optional(),
    },
    async (args) => toolResult(() => vault.countDedicatedOpenLoops({
      projectUid: args.project_uid,
      states: args.states,
      includeResolved: args.include_resolved,
      byProject: args.by_project,
    })),
  );

  server.tool(
    'vault_add_loop_evidence',
    'Append immutable evidence references to a dedicated loop with optimistic concurrency and a transactional event.',
    {
      loop_uid: z.string().min(1).max(200),
      evidence: z.array(z.object({
        kind: z.enum(EVIDENCE_KINDS),
        reference: z.string().min(1).max(4000),
        description: z.string().min(1).max(2000),
        immutable_hash: z.string().min(8).max(256).optional(),
      })).min(1).max(50),
      current_evidence_summary: z.string().min(1).max(5000),
      expected_version: z.number().int().positive(),
      idempotency_key: z.string().min(1).max(200),
      transition_to_verification: z.boolean().optional(),
      correlation_uid: z.string().max(200).optional(),
    },
    async (args) => toolResult(() => vault.addLoopEvidence({
      loopUid: args.loop_uid,
      evidence: args.evidence.map((item) => ({
        kind: item.kind,
        reference: item.reference,
        description: item.description,
        immutableHash: item.immutable_hash,
      })),
      currentEvidenceSummary: args.current_evidence_summary,
      actor: agent(),
      expectedVersion: args.expected_version,
      idempotencyKey: args.idempotency_key,
      transitionToVerification: args.transition_to_verification,
      correlationUid: args.correlation_uid,
    })),
  );

  server.tool(
    'vault_evaluate_project_gate',
    'Ask whether the project gate would admit new work, and record the answer. Asking blocks nothing. In a project whose lifecycle state is gate_active, vault_create_task really is refused while dedicated loops are open. Passing such a gate with urgent_safety is the user\'s to allow: Vault asks them itself.',
    {
      project_uid: z.string().min(1).max(200),
      work_intent: z.enum(WORK_INTENTS),
      related_loop_uid: z.string().max(200).optional(),
      authorization_request_uid: z.string().max(200).optional(),
      idempotency_key: z.string().min(1).max(200),
    },
    async (args, call) => replyOrResult(() => actOrAsk({ server, vault, call }, (actor) => vault.evaluateProjectGate({
      projectUid: args.project_uid,
      workIntent: args.work_intent,
      relatedLoopUid: args.related_loop_uid,
      actor,
      authorizationRequestUid: args.authorization_request_uid,
      idempotencyKey: args.idempotency_key,
    }), {
      question: () => askAboutBypass(vault.previewGateBypass(args.project_uid)),
      unchanged: 'The gate still applies.',
      elsewhere: FROM_A_CLIENT_THAT_CAN,
    })),
  );

  registerSnoozeAndResolutionTools(server, vault, agent);
  registerClassificationAndMigrationTools(server, vault, agent);
}

function registerSnoozeAndResolutionTools(
  server: McpServer,
  vault: Vault,
  agent: () => ActorContext,
): void {
  server.tool(
    'vault_request_loop_snooze',
    'Snooze a dedicated loop until a date, or until something happens. Vault asks the user itself, and the loop stays open and blocking until they say yes. If the client can\'t show questions, the request waits in the desktop app: the reply says so.',
    {
      loop_uid: z.string().min(1).max(200),
      reason: z.string().min(1).max(2000).describe('Why it can wait. The user sees it'),
      snoozed_until: z.string().optional().describe('When the snooze ends: a date like 2026-12-31 or a timestamp. Give this or dependency_trigger'),
      dependency_trigger: z.string().min(1).max(2000).optional().describe('What has to happen first'),
      expected_version: z.number().int().positive(),
      idempotency_key: z.string().min(1).max(200),
    },
    async (args, call) => replyOrResult(async () => {
      const { request } = vault.requestLoopSnooze({
        loopUid: args.loop_uid,
        reason: args.reason,
        snoozedUntil: args.snoozed_until,
        dependencyTrigger: args.dependency_trigger,
        requester: agent(),
        expectedVersion: args.expected_version,
        idempotencyKey: args.idempotency_key,
      });
      return decideSnooze({ server, vault, call }, request.requestUid, args.loop_uid);
    }),
  );

  server.tool(
    'vault_decide_loop_snooze',
    'Ask the user again about a snooze that is still waiting, for example after they picked "later". Vault asks them itself; you can\'t answer for them.',
    {
      request_uid: z.string().min(1).max(200),
      loop_uid: z.string().min(1).max(200),
    },
    async (args, call) => replyOrResult(() => decideSnooze({ server, vault, call }, args.request_uid, args.loop_uid)),
  );

  server.tool(
    'vault_resolve_open_loop',
    'Resolve a dedicated loop with outcome-specific evidence, expected_version, immutable event history, and gate read-back.',
    {
      loop_uid: z.string().min(1).max(200),
      outcome: z.enum(LOOP_OUTCOMES),
      resolution_note: z.string().min(1).max(5000),
      expected_version: z.number().int().positive(),
      idempotency_key: z.string().min(1).max(200),
      duplicate_of_loop_uid: z.string().max(200).optional(),
      correlation_uid: z.string().max(200).optional(),
    },
    async (args) => toolResult(() => vault.resolveOpenLoop({
      loopUid: args.loop_uid,
      outcome: args.outcome,
      resolutionNote: args.resolution_note,
      verifier: agent(),
      expectedVersion: args.expected_version,
      idempotencyKey: args.idempotency_key,
      duplicateOfLoopUid: args.duplicate_of_loop_uid,
      correlationUid: args.correlation_uid,
    })),
  );

  server.tool(
    'vault_recover_open_loop',
    'Governed recovery of a resolved dedicated loop. Requires policy authorization, a reason, idempotency, and expected_version.',
    {
      loop_uid: z.string().min(1).max(200),
      reason: z.string().min(1).max(5000),
      expected_version: z.number().int().positive(),
      idempotency_key: z.string().min(1).max(200),
      authorization_request_uid: z.string().max(200).optional(),
      recovery_state: z.enum(['open', 'verification_needed', 'awaiting_approval', 'awaiting_user', 'externally_blocked']).optional(),
      correlation_uid: z.string().max(200).optional(),
    },
    async (args) => toolResult(() => vault.recoverOpenLoop({
      loopUid: args.loop_uid,
      reason: args.reason,
      actor: agent(),
      expectedVersion: args.expected_version,
      idempotencyKey: args.idempotency_key,
      authorizationRequestUid: args.authorization_request_uid,
      recoveryState: args.recovery_state,
      correlationUid: args.correlation_uid,
    })),
  );
}

const ProjectConfigShape = {
  description: z.string().max(5000).optional(),
  canonical_root: z.string().max(2000).optional(),
  repository_url: z.string().max(2000).optional(),
  default_branch: z.string().max(200).optional(),
  owner_actor_uid: z.string().max(200).optional(),
  owner_role: z.string().max(100).optional(),
  memory_purpose: z.string().max(5000).optional(),
  authorization_policy_id: z.string().max(200).optional(),
  evidence_policy_id: z.string().max(200).optional(),
  type_config: z.record(z.string(), z.unknown()).optional(),
};

const ProjectConfigSchema = z.object(ProjectConfigShape);

function registerClassificationAndMigrationTools(
  server: McpServer,
  vault: Vault,
  agent: () => ActorContext,
): void {
  server.tool(
    'vault_classify_project',
    `Give a project from before v0.6.4 its type, so agents can save to it. Ask the user which type it is; never guess it from the name. ${PROJECT_TYPE_FIELDS} vault_list_projects has the version to pass.`,
    {
      project: z.string().min(1).max(200),
      target_type: z.enum(['work_project', 'brain_context']),
      config: ProjectConfigSchema,
      expected_version: z.number().int().min(0),
      idempotency_key: z.string().min(1).max(200),
      authorization_request_uid: z.string().max(200).optional(),
      dry_run: z.boolean().optional(),
    },
    async (args) => toolResult(() => vault.classifyProject({
      project: args.project,
      targetType: args.target_type,
      config: projectConfigFrom(args.config),
      actor: agent(),
      expectedVersion: args.expected_version,
      idempotencyKey: args.idempotency_key,
      authorizationRequestUid: args.authorization_request_uid,
      dryRun: args.dry_run,
    })),
  );

  server.tool(
    'vault_convert_project_type',
    'Turn a work project into a brain or the other way round. Vault asks the user itself; dry_run shows what would happen without asking. A project with dedicated loops can\'t become a brain, and a converted project starts with its gate off.',
    {
      project: z.string().min(1).max(200),
      target_type: z.enum(['work_project', 'brain_context']),
      config: ProjectConfigSchema,
      reason: z.string().min(1).max(2000),
      expected_version: z.number().int().min(0),
      idempotency_key: z.string().min(1).max(200),
      authorization_request_uid: z.string().max(200).optional(),
      dry_run: z.boolean().optional(),
    },
    async (args, call) => replyOrResult(() => actOrAsk({ server, vault, call }, (actor) => vault.convertProjectType({
      project: args.project,
      targetType: args.target_type,
      config: projectConfigFrom(args.config),
      reason: args.reason,
      actor,
      expectedVersion: args.expected_version,
      idempotencyKey: args.idempotency_key,
      authorizationRequestUid: args.authorization_request_uid,
      dryRun: args.dry_run,
    }), {
      question: () => {
        const project = vault.getProject(args.project)!;
        return {
          ...askAboutConversion({
            project: project.name,
            targetType: args.target_type,
            gateIsOn: project.lifecycleState === 'gate_active',
            reason: args.reason,
            askedBy: clientName(server),
          }),
          fingerprint: String(project.version),
        };
      },
      unchanged: 'The project was not converted.',
      elsewhere: FROM_A_CLIENT_THAT_CAN,
    })),
  );

  server.tool(
    'vault_inventory_legacy_loop_candidates',
    'Read-only report of memories that could become dedicated loops: next steps, snoozes, active debugging work and resolved items. It never creates a dedicated loop.',
    { project: z.string().max(200).optional() },
    async (args) => toolResult(() => vault.inventoryLegacyLoopCandidates(args.project)),
  );

  server.tool(
    'vault_get_open_loop_shadow_telemetry',
    'Compare the number of open memory loops and dedicated loops. gateEnforced says whether the project gate is on, so that open dedicated loops block new tasks.',
    { project: z.string().max(200).optional() },
    async (args) => toolResult(() => vault.getOpenLoopShadowTelemetry(args.project)),
  );
}

function projectConfigFrom(input: z.infer<typeof ProjectConfigSchema>) {
  return {
    description: input.description,
    canonicalRoot: input.canonical_root,
    repositoryUrl: input.repository_url,
    defaultBranch: input.default_branch,
    ownerActorUid: input.owner_actor_uid,
    ownerRole: input.owner_role,
    memoryPurpose: input.memory_purpose,
    authorizationPolicyId: input.authorization_policy_id,
    evidencePolicyId: input.evidence_policy_id,
    typeConfig: input.type_config,
  };
}

const SNOOZE_WAITS = 'The request waits in the desktop app, under Reviews, Proposals.';

/** Ask the user about a waiting request, and do what they say. */
async function decideSnooze(session: Session, requestUid: string, loopUid: string): Promise<Outcome<unknown>> {
  const { vault, server } = session;
  const findRequest = () => vault.listSnoozeRequests()
    .find((request) => request.requestUid === requestUid && request.loopUid === loopUid);
  const decide = (decision: 'approved' | 'denied', approver: ActorContext, expectedVersion: number) => vault.decideLoopSnooze({
    requestUid,
    loopUid,
    decision,
    reason: `Answered in ${approver.answeredIn ?? approver.actorUid}`,
    approver,
    expectedVersion,
    idempotencyKey: `${requestUid}:${decision}`,
  });
  if (!findRequest()) return settleWithoutUser(() => decide('approved', vault.agentActor(clientName(server)), vault.getDedicatedOpenLoop(loopUid)?.version ?? 1));

  const unchanged = 'The loop was not snoozed.';
  const decision = await askForDecision(session, {
    question: () => {
      const request = findRequest();
      if (!request) throw new Error(NOT_WAITING);
      return askAboutSnooze(request);
    },
    unchanged: `${unchanged} ${SNOOZE_WAITS}`,
    elsewhere: '',
  });
  if (decision.picked === null) return decision;
  if (decision.picked === 'cannot_ask') {
    return { reply: waitingForUser(`${unchanged} ${SNOOZE_WAITS}`, { request_uid: requestUid }) };
  }
  if (decision.picked === 'later') {
    return { reply: notDone(`The user will decide later. ${unchanged} ${SNOOZE_WAITS}`, { request_uid: requestUid }) };
  }

  const isYes = decision.picked === 'yes';
  const value = decide(isYes ? 'approved' : 'denied', decision.user, Number(decision.asked.fingerprint));
  return isYes ? { value } : { reply: notDone(`The user said no. ${unchanged}`) };
}

const NOT_WAITING = 'This request isn\'t waiting any more: it was answered, a newer one replaced it, its date has passed or the loop was closed.';

/** Some projects leave the decision to an outside provider. Its stored answer counts without asking the user. */
function settleWithoutUser<T>(settle: () => T): Outcome<T> {
  try {
    return { value: settle() };
  } catch (error) {
    if (error instanceof OpenLoopServiceError && error.code === 'USER_DECISION_REQUIRED') throw new Error(NOT_WAITING);
    throw error;
  }
}

type Outcome<T> = { value: T } | { reply: ToolReply };

/** Like toolResult, for what may end with a reply of its own. */
async function replyOrResult<T>(run: () => Promise<Outcome<T>>) {
  let reply: ToolReply | undefined;
  const result = await toolResult(async () => {
    const outcome = await run();
    if ('reply' in outcome) {
      reply = outcome.reply;
      return null;
    }
    return outcome.value;
  });
  return reply ?? result;
}

async function toolResult<T>(operation: () => T | Promise<T>) {
  try {
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(await operation(), null, 2) }],
    };
  } catch (error) {
    const payload = error instanceof OpenLoopServiceError
      ? { success: false, error: error.message, reason_code: error.code, details: error.details }
      : { success: false, error: describeError(error) };
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
      isError: true,
    };
  }
}
