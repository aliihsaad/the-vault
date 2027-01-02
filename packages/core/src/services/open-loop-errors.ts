export const OPEN_LOOP_REASON_CODES = [
  'PROJECT_NOT_FOUND',
  'PROJECT_UID_REQUIRED',
  'PROJECT_TYPE_REQUIRED',
  'PROJECT_ALREADY_CLASSIFIED',
  'PROJECT_NOT_CLASSIFIED',
  'PROJECT_TYPE_UNCHANGED',
  'WORK_PROJECT_FIELDS_REQUIRED',
  'BRAIN_CONTEXT_FIELDS_REQUIRED',
  'BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN',
  'AUTHORIZATION_POLICY_NOT_FOUND',
  'AUTHORIZATION_ACTION_NOT_ALLOWED',
  'AUTHORIZATION_DENIED',
  'USER_DECISION_REQUIRED',
  'CHANGED_SINCE_ASKED',
  'MERGE_NOT_POSSIBLE',
  'DELETE_NOT_POSSIBLE',
  'PROJECT_NOT_EMPTY',
  'APPROVAL_REQUEST_NOT_FOUND',
  'APPROVAL_REQUEST_MISMATCH',
  'APPROVAL_REQUEST_EXPIRED',
  'APPROVAL_ALREADY_RECORDED',
  'QUORUM_NOT_SATISFIED',
  'VERSION_CONFLICT',
  'IDEMPOTENCY_CONFLICT',
  'EVIDENCE_POLICY_NOT_FOUND',
  'TRANSACTION_FAILED',
] as const;

export type OpenLoopReasonCode = (typeof OPEN_LOOP_REASON_CODES)[number];

export class OpenLoopServiceError extends Error {
  readonly code: OpenLoopReasonCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: OpenLoopReasonCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'OpenLoopServiceError';
    this.code = code;
    this.details = details;
  }
}

export function isOpenLoopServiceError(error: unknown): error is OpenLoopServiceError {
  return error instanceof OpenLoopServiceError;
}
