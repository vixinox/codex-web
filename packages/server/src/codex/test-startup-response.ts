import type { JsonRpcMessage } from './stdio-transport.js'

export function startupResponse(message: JsonRpcMessage): JsonRpcMessage | undefined {
  if (message.method === 'initialize') return { id: message.id, result: {} }
  if (message.method === 'thread/list' || message.method === 'project/list')
    return { id: message.id, result: { data: [], nextCursor: null } }
  const fields: Record<string, string> = {
    'project/read': 'projectId',
    'project/create': 'name',
    'project/update': 'projectId',
    'project/delete': 'projectId',
    'thread/read': 'threadId',
    'thread/resume': 'threadId',
    'thread/archive': 'threadId',
    'thread/unarchive': 'threadId',
    'thread/delete': 'threadId',
  }
  if (message.method === 'thread/start' && JSON.stringify(message.params) === '{"projectId":false}')
    return {
      id: message.id,
      error: { code: -32600, message: 'Invalid request: expected a string' },
    }
  const field = typeof message.method === 'string' ? fields[message.method] : undefined
  if (field && JSON.stringify(message.params) === '{}')
    return {
      id: message.id,
      error: { code: -32600, message: 'Invalid request: missing field `' + field + '`' },
    }
  return undefined
}
