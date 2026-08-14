// dump-headers.mjs — 提取指定会话全部 request/header 事件序列
// 用法：node dump-headers.mjs <sessionId>
const SESSION = process.argv[2];
if (!SESSION) { console.error('usage: node dump-headers.mjs <sessionId>'); process.exit(2); }
const BASE = process.env.DSH_API_BASE || 'http://127.0.0.1:3080/api';

async function rpc(method, payload) {
  const id = `dump-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const res = await fetch(`${BASE}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: id, method, payload }),
  });
  const frame = await res.json();
  if (!frame.result || frame.result.ok !== true) throw new Error(JSON.stringify(frame.result && frame.result.error));
  return frame.result.value;
}

async function main() {
  let value = { events: [] };
  try { value = await rpc('session.history', { sessionId: SESSION, maxMessages: 1000 }); } catch (e) { console.error('history error: ' + e.message); }
  const entries = value.events || [];
  console.log(`total events: ${entries.length}`);
  let turn = 0;
  for (const entry of entries) {
    const ev = entry && entry.event;
    if (!ev) continue;
    if (ev.type === 'turn/start') turn++;
    if (ev.type === 'request/header') {
      const h = ev.data && ev.data.header;
      console.log(`seq=${ev.seq} turn≈${turn} reason=${ev.data && ev.data.reason} model=${h && h.config && h.config.model} provider=${h && h.config && h.config.provider}`);
    }
    if (ev.type === 'turn/end') {
      const r = ev.data && ev.data.reason;
      console.log(`  -- turn ${turn} end: ${r && r.kind}`);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
