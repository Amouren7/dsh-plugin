// global-check.mjs — 验证固化插件全局生效（无需 cordis 会话，默认 preset 即可）
// 流程：建普通会话 → 发实现类消息（应 flash）→ 发复查类消息（应 pro）
const BASE = process.env.DSH_API_BASE || 'http://127.0.0.1:3080/api';
const WORKSPACE = process.env.DSH_VERIFY_WORKSPACE || 'D:\\Deepseek Project\\auto-model-switch';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rid = () => `gc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function rpc(method, payload, timeoutMs = 60000) {
  const id = rid();
  const res = await fetch(`${BASE}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: id, method, payload }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const frame = await res.json();
  if (!frame.result || frame.result.ok !== true) throw new Error(JSON.stringify(frame.result && frame.result.error));
  return frame.result.value;
}

async function promptAndCollect(sessionId, text, label) {
  await rpc('session.prompt', { sessionId, mode: 'queue', content: [{ type: 'text', text }] });
  // 等待 turn/end（最多 120s）
  const deadline = Date.now() + 120000;
  let lastSeq = -1, done = false;
  while (Date.now() < deadline && !done) {
    await sleep(8000);
    const value = await rpc('session.history', { sessionId, maxMessages: 200 });
    let maxSeq = -1;
    for (const entry of value.events || []) {
      const ev = entry.event; if (!ev || typeof ev.seq !== 'number') continue;
      maxSeq = Math.max(maxSeq, ev.seq);
      if (ev.type === 'turn/end' && ev.data && ev.data.reason && ev.data.reason.kind === 'completed') done = true;
    }
    if (done && maxSeq === lastSeq) break;
    lastSeq = maxSeq;
  }
  // 提取本 turn 的 header（取该轮新增的最后一条 request/header）
  const value = await rpc('session.history', { sessionId, maxMessages: 200 });
  const headers = [];
  for (const entry of value.events || []) {
    const ev = entry.event;
    if (ev && ev.type === 'request/header' && ev.data && ev.data.header && ev.data.header.config) {
      headers.push(`${ev.data.reason}:${ev.data.header.config.model}`);
    }
  }
  console.log(`[${label}] "${text}" → headers: ${headers.join(' | ') || '(none)'}`);
  return headers;
}

async function main() {
  const created = await rpc('session.create', { cwd: WORKSPACE });
  const sessionId = created.sessionId;
  console.log(`session ${sessionId} preset=${created.agentPreset || '(default)'}`);
  const h1 = await promptAndCollect(sessionId, '请实现用户登录模块', 'T-implement');
  const h2 = await promptAndCollect(sessionId, '复查测试，检查边界条件', 'T-review');
  const h3 = await promptAndCollect(sessionId, '请实现用户登录模块', 'T-implement-2');
  const last = (h) => h.length ? h[h.length - 1].split(':')[1] : '';
  const ok = last(h1) === 'deepseek-v4-flash' && last(h2) === 'deepseek-v4-pro' && last(h3) === 'deepseek-v4-flash';
  console.log(ok ? '\n✅ GLOBAL PLUGIN ACTIVE: flash→pro→flash routing verified' : '\n❌ ROUTING NOT VERIFIED');
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error('FAILED: ' + (e.stack || e)); process.exit(1); });
