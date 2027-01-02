// ============================================================================
// Vault — Project Type Tools
// Creating a project, giving an old one its type, and changing that type.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { OpenLoopServiceError, PROJECT_TYPES, type Vault } from '@the-vault/core';
import { clientName } from './actor.js';
import { PROJECT_TYPE_FIELDS } from './project-admission.js';
import { askAboutConversion } from './questions.js';
import { describeError } from './tool-errors.js';
import { actOrAsk, type ToolReply } from './user-decision.js';

const FROM_A_CLIENT_THAT_CAN = 'They can do it from a client that shows questions, such as Claude Code or Codex.';

const ProjectConfigSchema = z.object({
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
});

export function registerProjectTypeTools(server: McpServer, vault: Vault): void {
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
    'Turn a work project into a brain or the other way round. Vault asks the user itself; dry_run shows what would happen without asking. A project with open next steps can\'t become a brain.',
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
      content: [{ type: 'text' as const, text: JSON.stringify(await operation()) }],
    };
  } catch (error) {
    const payload = error instanceof OpenLoopServiceError
      ? { success: false, error: error.message, reason_code: error.code, details: error.details }
      : { success: false, error: describeError(error) };
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
      isError: true,
    };
  }
}
