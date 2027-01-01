// ============================================================================
// Vault — User Decisions
// The steps every tool takes when something is the user's to decide: ask,
// accept nothing but a picked answer, and check that what they were asked
// about is still the same.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isOpenLoopServiceError, type ActorContext, type Vault } from '@the-vault/core';
import { clientName } from './actor.js';
import { askUser, type Answer, type CallContext } from './ask-user.js';
import { describeError } from './tool-errors.js';

/** One call of a tool that may have to ask. */
export interface Session {
  server: McpServer;
  vault: Vault;
  call: CallContext;
}

export interface DecisionQuestion<Choice extends string> {
  message: string;
  /** What the user can pick, in their words. */
  options: Record<Choice, string>;
  /** Changes when something does that the message doesn't show. */
  fingerprint?: string;
}

export interface DecisionRequest<Choice extends string> {
  /** Reads what the question is about, as it is now. Read again after the answer. */
  question(): DecisionQuestion<Choice>;
  /** What stays the same without a yes, such as "Nothing was deleted." */
  unchanged: string;
  /** Where else the user can decide, for when their client refuses every question. */
  elsewhere: string;
}

export type Decision<Choice extends string> =
  | { picked: Choice; user: ActorContext; asked: DecisionQuestion<Choice> }
  | { picked: null; reply: ToolReply }
  | { picked: 'cannot_ask' };

export type ToolReply = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: true;
};

export async function askForDecision<Choice extends string>(
  { server, vault, call }: Session,
  { question, unchanged, elsewhere }: DecisionRequest<Choice>,
): Promise<Decision<Choice>> {
  const asked = question();
  const answer = await askUser(server, call, { message: asked.message, options: Object.values(asked.options) });
  if (answer.kind === 'cannot_ask') return { picked: 'cannot_ask' };
  if (answer.kind === 'no_answer') {
    return { picked: null, reply: notDone(`${describeSilence(answer, elsewhere)} ${unchanged}`) };
  }

  const problem = findChange(asked, question);
  if (problem) {
    return { picked: null, reply: refused(`Something changed while the question was open. ${unchanged} ${problem}`) };
  }
  const [picked] = (Object.entries(asked.options) as Array<[Choice, string]>)
    .find(([, option]) => option === answer.option)!;
  return { picked, user: vault.userActor(clientName(server)), asked };
}

function findChange<Choice extends string>(
  asked: DecisionQuestion<Choice>,
  question: () => DecisionQuestion<Choice>,
): string | null {
  try {
    return JSON.stringify(question()) === JSON.stringify(asked) ? null : 'Look at it again before asking again.';
  } catch (error) {
    return describeError(error);
  }
}

function describeSilence(answer: Extract<Answer, { kind: 'no_answer' }>, elsewhere: string): string {
  switch (answer.how) {
    case 'declined':
      return `The question was refused, by the user or by a setting of their client. ${elsewhere}`;
    case 'closed':
      return 'The user closed the question without an answer.';
    case 'empty':
      return 'The client answered without a choice, which is no answer from the user.';
    case 'cancelled':
      return 'The call ended before the user answered.';
    case 'failed':
      return `The client could not show the question (${answer.detail}). ${elsewhere}`;
  }
}

/** A reply for something the user didn't agree to. Not an error: the tool did its job. */
export function notDone(message: string, more: Record<string, unknown> = {}): ToolReply {
  return { content: [{ type: 'text', text: JSON.stringify({ success: false, message, ...more }, null, 2) }] };
}

export const CANNOT_ASK = 'This client can\'t show the user a question';

/** A reply for something that now waits in the desktop app. */
export function waitingForUser(message: string, more: Record<string, unknown> = {}): ToolReply {
  return notDone(`${CANNOT_ASK}, so it waits for them. ${message} Tell the user, and don't report it as done.`, {
    waiting_for_user: true,
    ...more,
  });
}

/**
 * Do something as the agent. If Vault says that only the user may, ask them
 * and do it in their name.
 */
export async function actOrAsk<T>(
  session: Session,
  act: (actor: ActorContext) => T,
  request: DecisionRequest<'yes' | 'no'>,
): Promise<{ value: T } | { reply: ToolReply }> {
  const { server, vault } = session;
  try {
    return { value: act(vault.agentActor(clientName(server))) };
  } catch (error) {
    if (!isOpenLoopServiceError(error) || error.code !== 'USER_DECISION_REQUIRED') throw error;
  }

  const decision = await askForDecision(session, request);
  if (decision.picked === null) return decision;
  if (decision.picked === 'no') return { reply: notDone(`The user said no. ${request.unchanged}`) };
  if (decision.picked === 'cannot_ask') {
    return { reply: refused(`${CANNOT_ASK}, and only they can decide this. ${request.unchanged} ${request.elsewhere}`) };
  }
  return { value: act(decision.user) };
}

export function refused(message: string): ToolReply {
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}
