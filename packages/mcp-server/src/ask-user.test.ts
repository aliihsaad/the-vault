import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { askUser, type Answer } from './ask-user.js';

type ClientReply = () => Promise<ElicitResult>;

/** Ask through a real connection, and return what the tool heard. */
async function ask(capabilities: object, reply?: ClientReply, signal?: AbortSignal): Promise<Answer> {
  const server = new McpServer({ name: 'test', version: '1' });
  let heard: (answer: Answer) => void;
  const answer = new Promise<Answer>((resolve) => { heard = resolve; });
  server.registerTool('delete', { inputSchema: z.object({}) }, async (_args, extra) => {
    heard(await askUser(server, extra, { message: 'Delete it?', options: ['Yes, delete it', 'No, keep it'] }));
    return { content: [] };
  });

  const client = new Client({ name: 'test', version: '1' }, { capabilities });
  if (reply) client.setRequestHandler(ElicitRequestSchema, reply);
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  void client.callTool({ name: 'delete', arguments: {} }, undefined, { signal }).catch(() => {});
  return answer.finally(() => client.close());
}

const canAsk = { elicitation: { form: {} } };
const accept = (content?: ElicitResult['content']): ClientReply => async () => ({ action: 'accept', content });

describe('askUser', () => {
  it('returns the option the user picked', async () => {
    expect(await ask(canAsk, accept({ answer: 'Yes, delete it' }))).toEqual({ kind: 'picked', option: 'Yes, delete it' });
    expect(await ask(canAsk, accept({ answer: 'No, keep it' }))).toEqual({ kind: 'picked', option: 'No, keep it' });
  });

  it('works with clients that only say they can ask, without saying how', async () => {
    expect(await ask({ elicitation: {} }, accept({ answer: 'No, keep it' }))).toMatchObject({ kind: 'picked' });
  });

  it.each([
    ['no content', undefined],
    ['no answer', {}],
    ['an answer that was not offered', { answer: 'yes' }],
    ['an empty answer', { answer: '' }],
  ])('takes a yes with %s for no answer', async (_case, content) => {
    expect(await ask(canAsk, accept(content))).toEqual({ kind: 'no_answer', how: 'empty' });
  });

  it('tells a refused question from a closed one', async () => {
    expect(await ask(canAsk, async () => ({ action: 'decline' }))).toEqual({ kind: 'no_answer', how: 'declined' });
    expect(await ask(canAsk, async () => ({ action: 'cancel' }))).toEqual({ kind: 'no_answer', how: 'closed' });
  });

  it('ignores a yes that comes after the call has ended', async () => {
    const call = new AbortController();
    const answer = await ask(canAsk, async () => {
      call.abort();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { action: 'accept', content: { answer: 'Yes, delete it' } };
    }, call.signal);
    expect(answer).toEqual({ kind: 'no_answer', how: 'cancelled' });
  });

  it('reports a client that fails to show the question', async () => {
    const answer = await ask(canAsk, async () => { throw new Error('no window'); });
    expect(answer).toMatchObject({ kind: 'no_answer', how: 'failed', detail: expect.stringContaining('no window') });
  });

  it.each([[{}], [{ elicitation: { url: {} } }]])('says when the client cannot ask: %j', async (capabilities) => {
    expect(await ask(capabilities)).toEqual({ kind: 'cannot_ask' });
  });
});
