import { createRemoteJWKSet, jwtVerify } from 'jose';

const audience = 'ari:cloud:ecosystem::app/19d68ee0-6bcf-4267-b66d-f8e806285716';
const keys = createRemoteJWKSet(new URL('https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json'));

export const headers = { 'Cache-Control': 'private, no-store' };
type RequestId = string | number | null;

export function error(id: RequestId, code: number, message: string, status = 200, data?: object[]) {
  return Response.json({ jsonrpc: '2.0', id, error: { code, message, data } }, { status, headers });
}

export const unauthorized = () => error(null, 401, 'Unauthorized', 401);

interface Invocation {
  app: { id: string; installationId: string };
  context?: { cloudId?: string };
  principal?: string;
}

// Authenticate before reading the body or using any forwarded credentials.
export async function invocation(request: Request) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
  const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return unauthorized();
  try {
    const { payload } = await jwtVerify<Invocation>(token, keys, {
      // Forge tokens live about 25 seconds, so allow a few seconds of clock difference.
      audience, issuer: 'forge/invocation-token', requiredClaims: ['exp'], clockTolerance: 5,
    });
    if (payload.app?.id !== audience) return unauthorized();
    return payload;
  } catch {
    return unauthorized();
  }
}
