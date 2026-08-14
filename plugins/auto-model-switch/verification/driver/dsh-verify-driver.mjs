// dsh-verify-driver.mjs — 自主驱动 DSH web 实例创建 cordis preset 会话并执行验证任务
// 协议：HTTP POST /api，帧 { type:'client-request', rpcId, method, payload }
// 方法：session.create / session.prompt / session.history
// 用法：node dsh-verify-driver.mjs --task <文件路径> [--smoke] [--timeout-min N]
import { readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.DSH_API_BASE || 'http://127.0.0.1:3080/api';
const WORKSPACE = process.env.DSH_VERIFY_WORKSPACE || 'D:\\Deepseek Project';

const args = process.argv.slice(2);
const taskFile = args[args.indexOf('--task') + 1];
const smoke = args.includes('--smoke');
const timeoutMin = Number(args[args.indexOf('--timeout-min') + 1] || 20);
if (!taskFile) { console.error('usage: --task <file> [--smoke] [--timeout-min N]'); process.exit(2); }

const task = readFileSync(taskFile, 'utf8');

function rpcId() { return `verify-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }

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
  if (frame.type !== 'server-response' || frame.rpcId !== id) throw new Error(`bad response frame: ${JSON.stringify(frame).slice(0, 300)}`);
  if (!frame.result || frame.result.ok !== true) {
    const err = frame.result && frame.result.error;
    throw new Error(`RPC ${method} failed: ${JSON.stringify(err)}`);
  }
  return frame.result.value;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1. 创建 cordis preset 会话
  console.log(`[driver] creating cordis-preset session (workspace ${WORKSPACE})...`);
  const created = await rpc('session.create', { cwd: WORKSPACE, agentPreset: 'cordis' });
  const sessionId = created.sessionId;
  console.log(`[driver] session ${sessionId} preset=${created.agentPreset || '(default?)'}`);

  // 2. 发送任务
  const promptText = smoke
    ? '只回复：SMOKE_OK'
    : `你的工作目录是 ${WORKSPACE}。请完整执行以下验证任务（先读文件）：\n\n${task}`;
  console.log(`[driver] prompting session (${smoke ? 'SMOKE' : 'FULL'} task, ${promptText.length} chars)...`);
  const prompted = await rpc('session.prompt', {
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: promptText }],
  });
  console.log(`[driver] prompt accepted: ${JSON.stringify(prompted)}`);

  // 3. 轮询 history 直到最后 assistant seq 稳定
  const deadline = Date.now() + timeoutMin * 60000;
  let lastText = '';
  let lastSeq = -1;
  let stable = 0;
  let turnEnded = false;
  const outLines = [];
  while (Date.now() < deadline) {
    await sleep(10000);
    let value;
    try {
      value = await rpc('session.history', { sessionId, maxMessages: 100 });
    } catch (e) {
      console.log(`[driver] history poll error (retrying): ${e.message}`);
      continue;
    }
    const entries = value && Array.isArray(value.events) ? value.events : [];
    let maxSeq = -1;
    let text = '';
    for (const entry of entries) {
      const ev = entry && entry.event;
      if (!ev || typeof ev.seq !== 'number') continue;
      maxSeq = Math.max(maxSeq, ev.seq);
      if (ev.type === 'turn/end') turnEnded = true;
      if (ev.type === 'assistant/message' && ev.data && ev.data.message && Array.isArray(ev.data.message.content)) {
        const joined = ev.data.message.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('');
        if (joined) text = joined;
      }
    }
    if (turnEnded && maxSeq === lastSeq) break; // turn 结束且无新事件
    if (maxSeq === lastSeq) {
      stable++;
      if (stable >= 3) break; // 30s 无新事件
    } else {
      stable = 0;
      lastSeq = maxSeq;
      outLines.push(`[driver] progress: seq=${maxSeq} turnEnded=${turnEnded} lastText=${text.slice(0, 80).replace(/\n/g, ' ')}`);
    }
    lastText = text;
  }

  // 4. 输出
  const outFile = smoke ? 'smoke-result.txt' : 'verify-result.txt';
  writeFileSync(outFile, lastText, 'utf8');
  console.log(`[driver] done (seq=${lastSeq}). Final text (${lastText.length} chars) written to ${outFile}`);
  console.log('--- final assistant text (head 4000) ---');
  console.log(lastText.slice(0, 4000));
  if (Date.now() >= deadline) { console.error('[driver] TIMEOUT'); process.exit(3); }
  process.exit(0);
}

main().catch((e) => { console.error(`[driver] FAILED: ${e.stack || e}`); process.exit(1); });
