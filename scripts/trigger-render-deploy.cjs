'use strict';

function buildDeployUrl(hook, revision) {
  if (!/^[a-f0-9]{40}$/i.test(String(revision || ''))) {
    throw new Error('A full verified Git commit SHA is required.');
  }
  let url;
  try { url = new URL(hook); }
  catch { throw new Error('RENDER_DEPLOY_HOOK_URL must be configured.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'api.render.com' || !url.pathname.startsWith('/deploy/') || !url.searchParams.get('key') || url.username || url.password) {
    throw new Error('RENDER_DEPLOY_HOOK_URL must be an HTTPS Render deploy hook with a key.');
  }
  url.searchParams.set('ref', revision);
  return url.toString();
}

async function deploy(env = process.env, send = fetch) {
  const url = buildDeployUrl(env.RENDER_DEPLOY_HOOK_URL, env.GITHUB_SHA);
  let response;
  try { response = await send(url, { method: 'POST', signal: AbortSignal.timeout(30000) }); }
  catch { throw new Error('Render deploy request failed. Check deployment status before retrying.'); }
  if (!response.ok) throw new Error(`Render rejected the deploy request (HTTP ${response.status}).`);
  console.log(`Requested Render deployment of verified revision ${env.GITHUB_SHA}.`);
}

if (require.main === module) {
  deploy().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { buildDeployUrl, deploy };
