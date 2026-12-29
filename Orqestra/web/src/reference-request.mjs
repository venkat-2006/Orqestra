const nonMutatingPosts = new Set(['/auth/login', '/workflows/validate', '/workflows/validate-document']);

export function requiresConfirmation(method, pathname) {
  return !['GET','HEAD','OPTIONS'].includes(method) &&
    !(method === 'POST' && nonMutatingPosts.has(pathname.replace(/\/$/, '')));
}

export async function referenceFetch(input, init) {
  const source = input instanceof Request ? input : new URL(input, location.origin);
  const request = new Request(source, { ...init, credentials: 'omit', redirect: 'error' });
  const target = new URL(request.url);
  if (target.origin !== location.origin || target.username || target.password) {
    throw new Error('Interactive requests are restricted to this Orqestra instance.');
  }
  if (requiresConfirmation(request.method, target.pathname) &&
      !window.confirm(request.method + ' ' + target.pathname + ' will change this instance. Send the request?')) {
    throw new Error('Request cancelled. No changes were sent.');
  }
  return fetch(request);
}
