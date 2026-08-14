// dsh-verify-driver2.mjs — 多轮验证驱动：cordis 会话逐用例交互 + 从 history 提取 request/header 观测
// 用法：node dsh-verify-driver2.mjs --cases cases.json [--timeout-min N]
import { readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.DSH_API_BASE || 'http://127.0.0.1:3080/api';
const WORKSPACE = process.env.DSH_VERIFY_WORKSPACE || 'D:\\Deepseek Project';

const args = process.argv.slice(2);
const casesFile = args[args.indexOf('--cases') + 1];
const timeoutMin = Number(args[args.indexOf('--timeout-min') + 1] || 30);
if (!casesFile) { console.error('usage: --cases <json>'); process.exit(2); }
const cases = JSON.parse(readFileSync(casesFile, 'utf8'));

function rpcId() { return `vfy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }

async function rpc(method, payload, timeoutMs = 60000) {
  const id = rpcId();
  const res = await fetch(`${BASE}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: id, method, payload }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const frame = await res.json();
  if (frame.type !== 'server-response' || frame.rpcId !== id) throw new Error(`bad frame: ${JSON.stringify(frame).slice(0, 200)}`);
  if (!frame.result || frame.result.ok !== true) throw new Error(`RPC ${method} failed: ${JSON.stringify(frame.result && frame.result.error)}`);
  return frame.result.value;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitTurnEnd(sessionId, fromSeq, deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  let lastSeq = -1;
  let stable = 0;
  while (Date.now() < deadline) {
    await sleep(8000);
    let value;
    try { value = await rpc('session.history', { sessionId, maxMessages: 200 }); }
    catch { continue; }
    const entries = value && Array.isArray(value.events) ? value.events : [];
    let maxSeq = -1;
    let turnEnded = false;
    let turnOk = null; // true=completed
    for (const entry of entries) {
      const ev = entry && entry.event;
      if (!ev || typeof ev.seq !== 'number') continue;
      maxSeq = Math.max(maxSeq, ev.seq);
      if (ev.type === 'turn/end') {
        turnEnded = true;
        turnOk = ev.data && ev.data.reason && ev.data.reason.kind === 'completed';
      }
    }
    if (maxSeq < fromSeq) continue;
    if (turnEnded && maxSeq === lastSeq) return { seq: maxSeq, ok: turnOk };
    if (maxSeq === lastSeq) { stable++; if (stable >= 3) return { seq: maxSeq, ok: turnOk }; }
    else { stable = 0; lastSeq = maxSeq; }
  }
  return { seq: lastSeq, ok: null, timeout: true };
}

// 从事件序列提取观测：request/header 与 assistant 文本
function extractObservations(entries, fromSeq) {
  const headers = [];
  const texts = [];
  for (const entry of entries) {
    const ev = entry && entry.event;
    if (!ev || typeof ev.seq !== 'number' || ev.seq < fromSeq) continue;
    if (ev.type === 'request/header' && ev.data && ev.data.header && ev.data.header.config) {
      headers.push({ seq: ev.seq, reason: ev.data.reason, provider: ev.data.header.config.provider, model: ev.data.header.config.model });
    }
    if (ev.type === 'assistant/message' && ev.data && ev.data.message && Array.isArray(ev.data.message.content)) {
      const joined = ev.data.message.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('');
      if (joined) texts.push({ seq: ev.seq, text: joined });
    }
  }
  return { headers, texts };
}

async function main() {
  const created = await rpc('session.create', { cwd: WORKSPACE, agentPreset: 'cordis' });
  const sessionId = created.sessionId;
  console.log(`[driver] session ${sessionId} preset=${created.agentPreset}`);

  const report = { sessionId, created: new Date().toISOString(), cases: [] };
  let baseSeq = -1;
  let caseIndex = 0;
  for (const c of cases) {
    caseIndex++;
    const promptText = c.prompt;
    console.log(`[driver] case ${caseIndex}/${cases.length} [${c.label}] (${promptText.length} chars)`);
    let accepted;
    try {
      accepted = await rpc('session.prompt', { sessionId, mode: 'queue', content: [{ type: 'text', text: promptText }] });
    } catch (e) {
      report.cases.push({ label: c.label, error: e.message });
      console.log(`[driver]   prompt error: ${e.message}`);
      continue;
    }
    const fromSeq = baseSeq;
    const turn = await waitTurnEnd(sessionId, fromSeq, timeoutMin * 60000 / cases.length + 60000);
    // 拉最新 history
    let value;
    try { value = await rpc('session.history', { sessionId, maxMessages: 400 }); } catch { value = { events: [] }; }
    const entries = value && Array.isArray(value.events) ? value.events : [];
    for (const entry of entries) { const ev = entry && entry.event; if (ev && typeof ev.seq === 'number') baseSeq = Math.max(baseSeq, ev.seq); }
    const obs = extractObservations(entries, fromSeq === -1 ? 0 : fromSeq + 1);
    const lastText = obs.texts.length ? obs.texts[obs.texts.length - 1].text : '';
    report.cases.push({
      label: c.label,
      accepted: accepted.accepted,
      turnOk: turn.ok,
      timeout: !!turn.timeout,
      headers: obs.headers.slice(-12),
      assistantTail: lastText.slice(-600),
    });
    console.log(`[driver]   turnOk=${turn.ok} headers=${obs.headers.length} tail=${lastText.slice(-120).replace(/\n/g, ' ')}`);
  }

  // 汇总判定
  const H = (c) => (c && c.headers && c.headers.length ? c.headers.map((h) => h.model).join('>') : '(none)');
  const verdicts = [];
  const byLabel = (l) => report.cases.find((c) => c.label === l);
  const j = (label, pass, note) => verdicts.push({ label, pass, note });

  const i1 = byLabel('install-p0');
  j('install-p0', !!(i1 && i1.turnOk), i1 && i1.turnOk ? '插件安装轮完成' : '安装轮未完成');

  const t1 = byLabel('T1-plan'); const t1b = byLabel('T1b-design');
  const t1Models = [...(t1 ? t1.headers : []), ...(t1b ? t1b.headers : [])].filter((h) => h.reason !== 'initial').map((h) => h.model);
  j('T1 plan→design 用 pro', t1b ? t1Models.includes('deepseek-v4-pro') : false, `plan 轮与设计轮模型: ${t1Models.join('>') || '(无请求)'}`);

  const t2b = byLabel('T2b-implement-ref');
  j('T2b 引用设计实现→flash', !!(t2b && t2b.turnOk && t2b.headers.length && t2b.headers[t2b.headers.length - 1].model === 'deepseek-v4-flash'), `模型序列: ${H(t2b)}`);

  const t3 = byLabel('T3-review');
  j('T3 复查→pro', !!(t3 && t3.turnOk && t3.headers.length && t3.headers[t3.headers.length - 1].model === 'deepseek-v4-pro'), `模型序列: ${H(t3)}`);

  const t4 = ['T4-1', 'T4-2', 'T4-3'].map(byLabel);
  const t4allFlash = t4.every((c) => c && c.headers.length && c.headers.every((h) => h.model === 'deepseek-v4-flash'));
  j('T4 连续无关键词→全 flash 不抖动', !!t4allFlash, t4.map((c) => `${c.label}=${H(c)}`).join(' | '));

  const t7 = byLabel('T7-tool-result');
  const t7flash = t7 && t7.headers.length && t7.headers.every((h) => h.model === 'deepseek-v4-flash');
  j('T7 工具结果含 verify 不触发切换', !!t7flash, `模型序列: ${H(t7)}`);

  const t8s = byLabel('T8-setup'); const t8v = byLabel('T8-verify');
  const t8vModels = t8v ? t8v.headers.map((h) => h.model) : [];
  j('T8 降级后设计请求仍 flash', !!(t8s && t8v && t8vModels.length && t8vModels.every((m) => m === 'deepseek-v4-flash')), `降级轮=${t8s.turnOk} 验证轮模型: ${t8vModels.join('>') || '(无请求)'}`);

  report.verdicts = verdicts;
  const outFile = 'verify-report.json';
  writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n[driver] report written to ${outFile}`);
  for (const v of verdicts) console.log(`${v.pass ? 'PASS' : 'FAIL'}  ${v.label} — ${v.note}`);
  process.exit(0);
}

main().catch((e) => { console.error(`[driver] FAILED: ${e.stack || e}`); process.exit(1); });
