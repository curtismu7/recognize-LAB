export function workspaceId() {
  try {
    let id = sessionStorage.getItem('rcg-workspace');
    if (!id) { id = crypto.randomUUID(); sessionStorage.setItem('rcg-workspace', id); }
    return id;
  } catch { return 'browser-session'; }
}
export async function request(path, { method = 'GET', body } = {}) {
  try {
    const response = await fetch(path, { method, headers: { 'X-Workspace-Id': workspaceId(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch { return { ok: false, status: 0, data: { error: 'unreachable', message: 'The lab server is unreachable. Check that it is running, then retry.' } }; }
}
export const get = (path) => request(path);
export const post = (path, body = {}) => request(path, { method: 'POST', body });
export const put = (path, body) => request(path, { method: 'PUT', body });
