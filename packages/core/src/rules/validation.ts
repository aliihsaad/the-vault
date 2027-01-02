// ============================================================================
// Vault — Validation Schemas (Zod)
// Runtime validation for all inputs.
// ============================================================================

import { z } from 'zod';
import { endOfInput, InvalidDateError, startOfInput } from '../utils/date-input.js';
import {
  MemoryTypeSchema,
  RoutineTypeSchema,
  StatusInputSchema,
  PrioritySchema,
  SourceAppSchema,
  OutcomeSchema,
  ProjectTypeSchema,
  ActorKindSchema,
  ReportKindSchema,
} from './controlled-values.js';

export const MEMORY_CONTENT_MAX_CHARS = 2 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Dates — typed in any time zone, compared and stored as UTC
// ---------------------------------------------------------------------------
const RangeStartSchema = dateSchema(startOfInput);
const RangeEndSchema = dateSchema(endOfInput);

function dateSchema(read: (value: string, field: string) => string) {
  return z.string().transform((value, context) => {
    try {
      return read(value, 'date');
    } catch (error) {
      if (!(error instanceof InvalidDateError)) throw error;
      context.addIssue({ code: 'custom', message: error.detail });
      return z.NEVER;
    }
  });
}

// ---------------------------------------------------------------------------
// Save Memory Input
// ---------------------------------------------------------------------------
export const SaveMemoryInputSchema = z.object({
  title: z.string().min(1).max(200),
  project: z.string().min(1).max(100),
  memoryType: MemoryTypeSchema,
  subject: z.string().min(1).max(300),
  summary: z.string().min(1).max(5000),
  content: z.string().max(MEMORY_CONTENT_MAX_CHARS).optional(),
  keywords: z.array(z.string().max(50)).max(20).optional().default([]),
  tags: z.array(z.string().max(50)).max(20).optional().default([]),
  routineType: RoutineTypeSchema.optional(),
  status: StatusInputSchema.optional().default('active'),
  priority: PrioritySchema.optional().default('normal'),
  sourceApp: SourceAppSchema.optional().default('manual'),
  sourceSessionId: z.string().max(200).optional(),
  nextSteps: z.array(z.string().max(500)).max(20).optional().default([]),
  openLoop: z.boolean().optional().default(false),
  relatedItemIds: z.array(z.string()).max(50).optional().default([]),
  relatedFiles: z.array(z.string()).max(50).optional().default([]),
  supersedes: z.array(z.string()).max(50).optional().default([]),
});

export type ValidatedSaveInput = z.infer<typeof SaveMemoryInputSchema>;

// ---------------------------------------------------------------------------
// Find Memory Query
// ---------------------------------------------------------------------------
export const FindMemoryQuerySchema = z.object({
  project: z.string().optional(),
  memoryType: MemoryTypeSchema.optional(),
  subject: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  status: StatusInputSchema.optional(),
  priority: PrioritySchema.optional(),
  promoted: z.boolean().optional(),
  sourceApp: SourceAppSchema.optional(),
  dateFrom: RangeStartSchema.optional(),
  dateTo: RangeEndSchema.optional(),
  limit: z.number().int().min(1).max(1000).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

export type ValidatedFindQuery = z.infer<typeof FindMemoryQuerySchema>;

// ---------------------------------------------------------------------------
// Recall Query
// ---------------------------------------------------------------------------
export const RecallQuerySchema = z.object({
  project: z.string().optional(),
  subject: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  queryText: z.string().optional(),
  limit: z.number().int().min(1).max(50).optional().default(10),
});

export type ValidatedRecallQuery = z.infer<typeof RecallQuerySchema>;

// ---------------------------------------------------------------------------
// Update Memory Input
// ---------------------------------------------------------------------------
export const UpdateMemoryInputSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  subject: z.string().min(1).max(300).optional(),
  summary: z.string().min(1).max(5000).optional(),
  content: z.string().max(MEMORY_CONTENT_MAX_CHARS).optional(),
  keywords: z.array(z.string().max(50)).max(20).optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  routineType: RoutineTypeSchema.optional(),
  status: StatusInputSchema.optional(),
  promoted: z.boolean().optional(),
  priority: PrioritySchema.optional(),
  nextSteps: z.array(z.string().max(500)).max(20).optional(),
  openLoop: z.boolean().optional(),
  relatedItemIds: z.array(z.string()).max(50).optional(),
  relatedFiles: z.array(z.string()).max(50).optional(),
  supersedes: z.array(z.string()).max(50).optional(),
});

export type ValidatedUpdateInput = z.infer<typeof UpdateMemoryInputSchema>;

// ---------------------------------------------------------------------------
// Resolve Loop Input (vault_resolve_loop)
// ---------------------------------------------------------------------------
export const ResolveLoopInputSchema = z.object({
  itemUid: z.string().min(1).max(200),
  outcome: OutcomeSchema,
  resolutionNote: z.string().max(2000).optional(),
});

export type ValidatedResolveLoopInput = z.infer<typeof ResolveLoopInputSchema>;

// ---------------------------------------------------------------------------
// Exhaustive Open Loop Inputs
// ---------------------------------------------------------------------------
export const ListOpenLoopsInputSchema = z.object({
  project: z.string().min(1).max(100).optional(),
  tags: z.array(z.string().min(1).max(50)).max(20).optional().default([]),
  priority: PrioritySchema.optional(),
  createdFrom: RangeStartSchema.optional(),
  createdTo: RangeEndSchema.optional(),
  includeSnoozed: z.boolean().optional().default(false),
  includeQuiet: z.boolean().optional().default(false),
  maybeFinished: z.boolean().optional().default(false),
  limit: z.number().int().min(1).max(1000).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

export type ValidatedListOpenLoopsInput = z.infer<typeof ListOpenLoopsInputSchema>;

export const CountOpenLoopsInputSchema = z.object({
  project: z.string().min(1).max(100).optional(),
  tags: z.array(z.string().min(1).max(50)).max(20).optional().default([]),
  priority: PrioritySchema.optional(),
  createdFrom: RangeStartSchema.optional(),
  createdTo: RangeEndSchema.optional(),
  includeSnoozed: z.boolean().optional().default(false),
  includeQuiet: z.boolean().optional().default(false),
  maybeFinished: z.boolean().optional().default(false),
  byProject: z.boolean().optional().default(false),
});

export type ValidatedCountOpenLoopsInput = z.infer<typeof CountOpenLoopsInputSchema>;

export const ResolveLoopBatchInputSchema = z.object({
  items: z.array(z.object({
    itemUid: z.string().min(1).max(200),
    outcome: OutcomeSchema,
    resolutionNote: z.string().max(2000).optional(),
  })).min(1).max(100),
});

export type ValidatedResolveLoopBatchInput = z.infer<typeof ResolveLoopBatchInputSchema>;

// ---------------------------------------------------------------------------
// Projects and who decides
// ---------------------------------------------------------------------------
const NonEmptyTrimmedString = z.string().trim().min(1);

// ---------------------------------------------------------------------------
// Report Problem Input (vault_report)
// ---------------------------------------------------------------------------
export const ReportProblemInputSchema = z.object({
  kind: ReportKindSchema,
  whatHappened: NonEmptyTrimmedString.max(2000),
  expected: NonEmptyTrimmedString.max(2000).optional(),
  tool: NonEmptyTrimmedString.max(100).optional(),
  project: NonEmptyTrimmedString.max(100).optional(),
  question: NonEmptyTrimmedString.max(2000).optional(),
  rightItemUid: NonEmptyTrimmedString.max(200).optional(),
});

const IdempotencyKeySchema = NonEmptyTrimmedString.max(200);

export const ActorContextSchema = z.object({
  actorUid: NonEmptyTrimmedString.max(200),
  actorKind: ActorKindSchema,
  roles: z.array(NonEmptyTrimmedString.max(100)).max(50).default([]),
  onBehalfOf: z.string().trim().min(1).max(200).optional(),
  answeredIn: z.string().trim().min(1).max(100).optional(),
  externalProvider: z.string().trim().max(200).optional(),
  externalDecisionId: z.string().trim().max(500).optional(),
  externalApproved: z.boolean().optional(),
});

const ProjectTypeConfigSchema = z.object({
  description: z.string().trim().min(1).max(5000).optional(),
  canonicalRoot: z.string().trim().min(1).max(2000).optional(),
  repositoryUrl: z.string().trim().min(1).max(2000).optional(),
  defaultBranch: z.string().trim().min(1).max(200).optional(),
  ownerActorUid: z.string().trim().min(1).max(200).optional(),
  ownerRole: z.string().trim().min(1).max(100).optional(),
  memoryPurpose: z.string().trim().min(1).max(5000).optional(),
  authorizationPolicyId: z.string().trim().min(1).max(200).optional(),
  evidencePolicyId: z.string().trim().min(1).max(200).optional(),
  typeConfig: z.record(z.string(), z.unknown()).optional().default({}),
});

function validateProjectTypeFields(
  projectType: 'work_project' | 'brain_context',
  config: z.infer<typeof ProjectTypeConfigSchema>,
  context: z.RefinementCtx,
  parentPath: string[] = [],
): void {
  if (projectType === 'work_project') {
    if (!config.description) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [...parentPath, 'description'], message: 'Work projects require a description' });
    }
    if (!config.canonicalRoot) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [...parentPath, 'canonicalRoot'], message: 'Work projects require a canonical source or artifact root' });
    }
  } else if (!config.memoryPurpose) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: [...parentPath, 'memoryPurpose'], message: 'Brain contexts require a memory purpose' });
  }
}

export const CreateProjectInputSchema = ProjectTypeConfigSchema.extend({
  name: NonEmptyTrimmedString.max(100),
  projectType: ProjectTypeSchema.refine(
    (value): value is 'work_project' | 'brain_context' => value !== 'unclassified',
    'New projects require an explicit work_project or brain_context type',
  ),
}).superRefine((input, context) => validateProjectTypeFields(input.projectType, input, context));

export const ProjectClassificationConfigSchema = ProjectTypeConfigSchema;

export const ClassifyProjectInputSchema = z.object({
  project: NonEmptyTrimmedString.max(200),
  targetType: z.enum(['work_project', 'brain_context']),
  config: ProjectClassificationConfigSchema,
  actor: ActorContextSchema,
  expectedVersion: z.number().int().min(0),
  idempotencyKey: IdempotencyKeySchema,
  authorizationRequestUid: z.string().trim().min(1).max(200).optional(),
  dryRun: z.boolean().optional().default(false),
}).superRefine((input, context) => validateProjectTypeFields(input.targetType, input.config, context, ['config']));

export const ConvertProjectTypeInputSchema = ClassifyProjectInputSchema.and(z.object({
  reason: NonEmptyTrimmedString.max(2000),
}));
