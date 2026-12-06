#!/usr/bin/env node
// Reset the selected in-memory workspace on a running lab. It signs out, ends any held call, clears the chat and restores the default story pack; the mode stays.
const port = Number(process.env.PORT || process.env.HOST_PORT || 7852);
const base = `http://127.0.0.1:${port}`;
const workspaceId = process.env.WORKSPACE_ID || 'default';
try {
  const response = await fetch(`${base}/api/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, 'X-Workspace-Id': workspaceId },
    body: '{}'
  });
  const result = await response.json();
  if (!response.ok || result.reset !== true || !result.diagramPositions || Object.keys(result.diagramPositions).length !== 0) {
    throw new Error(result.message || 'Reset returned an unexpected response.');
  }
  console.log(`reset: workspace ${workspaceId} restored (signed out, chat cleared)`);
} catch (error) {
  console.error(`reset: FAIL — ${error.message}`);
  process.exit(1);
}
