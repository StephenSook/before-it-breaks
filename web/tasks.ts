import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

type State = 'TASK_STATE_COMPLETED' | 'TASK_STATE_FAILED' | 'TASK_STATE_REJECTED';
type Answer = { state: State; text: string };
type Finished = Answer & { contextId: string; messageId: string; timestamp: string };

function task(id: string, { contextId, messageId, timestamp, state, text }: Finished) {
  const message = { role: 'ROLE_AGENT', parts: [{ text }], messageId, taskId: id, contextId };
  return { id, contextId, status: { state, message, timestamp } };
}

// Only context and task IDs from this installation and caller can be read back.
// A task holds the finished reply. It never holds a token or the incoming message.
export function taskIds(installation: string, cloud: string, caller: ['account' | 'token', string]) {
  const encoded = process.env.BIB_AGENT_KEY;
  if (!encoded || encoded.length !== 43) return;
  const key = Buffer.from(encoded, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== encoded || key.every(byte => byte === key[0])) return;

  function mac(kind: string, body: string) {
    return createHmac('sha256', key).update(JSON.stringify([kind, installation, cloud, caller, body])).digest('base64url');
  }

  function sign(kind: string, value: object) {
    const body = Buffer.from(JSON.stringify(value)).toString('base64url');
    return body + '.' + mac(kind, body);
  }

  function open(kind: string, id: string) {
    const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(id);
    if (!match || !timingSafeEqual(Buffer.from(match[2]!), Buffer.from(mac(kind, match[1]!)))) return;
    return JSON.parse(Buffer.from(match[1]!, 'base64url').toString());
  }

  return {
    context(issue: string | undefined) {
      return sign('context', { id: randomUUID(), issue });
    },
    readContext(id: string): { issue?: string } | undefined {
      return open('context', id);
    },
    finish(contextId: string, answer: Answer) {
      const result = { contextId, ...answer, messageId: randomUUID(), timestamp: new Date().toISOString() };
      return task(sign('task', result), result);
    },
    read(id: string) {
      const result = open('task', id);
      return result && task(id, result);
    },
  };
}
