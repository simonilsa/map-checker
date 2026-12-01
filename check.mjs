// Drives the makers' runs of newly sent Apex Rush maps again, in the real game, and lets the map in or turns it down.
// Environment: SITE_URL, SUPABASE_URL, SUPABASE_SERVICE_KEY. With --count it only prints how many maps are waiting.
const { SITE_URL, SUPABASE_URL, SUPABASE_SERVICE_KEY, CHROME } = process.env;
if (!SITE_URL || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) { console.error('SITE_URL, SUPABASE_URL or SUPABASE_SERVICE_KEY is missing'); process.exit(1); }
const site = SITE_URL.replace(/\/$/, ''), db = SUPABASE_URL.replace(/\/$/, '');
const headers = { apikey: SUPABASE_SERVICE_KEY, 'Content-Type': 'application/json', ...(/^eyJ/.test(SUPABASE_SERVICE_KEY) ? { Authorization: 'Bearer ' + SUPABASE_SERVICE_KEY } : {}) };
const rpc = async (fn, body) => { const r = await fetch(`${db}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) }); const t = await r.text(); if (!r.ok) throw new Error(`${fn}: HTTP ${r.status}`); return t ? JSON.parse(t) : null; };
if (process.argv.includes('--count')) { const n = await rpc('pg_um_waiting', {}); console.log('waiting=' + (Number.isInteger(n) ? n : 0)); process.exit(0); }

const MAX_TRIES = 5;
// one map, in a fresh page that can reach nothing but the game's own files
async function check(browser, job) {
  const MATCH = 0.3, ctx = await browser.newContext({ viewport: { width: 960, height: 640 } }), page = await ctx.newPage(); page.setDefaultTimeout(240000);
  await page.route('**/*', (r) => { const u = new URL(r.request().url()); return u.origin === new URL(site).origin && r.request().method() === 'GET' ? r.continue() : /^(data|blob):/.test(u.protocol) ? r.continue() : r.abort(); });
  try {
    await page.addInitScript(() => { try { localStorage.setItem('pg:apex-rush:gfx', '"low"'); } catch (e) { /* no storage */ } });
    const bad = []; page.on('response', (r) => { if (r.status() >= 400 && bad.length < 5) bad.push(r.status() + ' ' + new URL(r.url()).pathname); });
    const res = await page.goto(site + '/play/apex-rush/'); console.log('page', res && res.status(), res && res.headers()['cf-mitigated'] ? 'Cloudflare challenge' : '', await page.title());
    try { await page.waitForFunction(() => window.GP && GP._apex && GP._apex.FE && GP._apex.FE.on, null, { timeout: 150000 }); }
    catch (e) { const t = await page.evaluate(() => document.title + ' | ' + (document.body ? document.body.innerText.slice(0, 160).replace(/\s+/g, ' ') : '')).catch(() => ''); throw new Error('the game did not open on ' + site + ': ' + t + ' ' + bad.join(', ')); } await page.evaluate(() => GP.loadLib('lib/apexedit'));
    const pre = await page.evaluate(async (j) => {
      const U = GP._um, n = U.cleanName(j.title); if (n !== j.title || U.nameBad(n)) return 'name';
      let d, run; try { d = JSON.parse(j.map); run = JSON.parse(j.run); } catch (e) { return 'map'; } if (j.map.length > U.LIM.bytes || j.run.length > U.LIM.bytes) return 'limits';
      let m; try { m = U.unpack(d); } catch (e) { return /limits|lists/.test(e.message) ? 'limits' : 'map'; } if (JSON.stringify(U.pack(m)) !== JSON.stringify(d) || m.env !== j.env || m.mood !== j.mood) return 'map'; if ((await U.hashOf(m)) !== j.hash) return 'hash';
      if (U.problems(m).length) return 'start'; try { U.readRun(run); } catch (e) { return 'path'; } if (run.ms !== j.ms || run.n > U.LIM.steps || Math.round(run.n * 1000 / 240) !== run.ms) return 'time'; U.check(j.map, run, j.pic); return '';
    }, job);
    if (pre) return { ok: false, why: pre };
    await page.waitForFunction(() => GP._um.result, null, { timeout: 300000 }); const r = await page.evaluate(() => GP._um.result);
    if (r.ok && r.ms === job.ms && r.cp === r.gates && !(r.pic >= MATCH)) return { ok: false, why: 'pic', r };
    if (r.ok && r.ms === job.ms && r.cp === r.gates) return { ok: true, why: '', r };
    return { ok: false, why: { time: 'time', length: 'time', finish: 'gates', error: 'map' }[r.why] || 'path', r };
  } finally { await ctx.close(); }
}

const { chromium } = await import('playwright');
const jobs = await rpc('pg_um_queue', { p_n: 8 }); console.log(jobs.length, 'maps to check'); if (!jobs.length) process.exit(0);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], ...(CHROME ? { executablePath: CHROME } : {}) }); let failed = 0;
for (const job of jobs) {
  const t = Date.now();
  try { const q = await check(browser, job); await rpc('pg_um_judge', { p_sid: job.sid, p_ok: q.ok, p_why: q.why }); console.log(job.id, 'v' + job.ver, q.ok ? 'live' : 'rejected: ' + q.why, Math.round((Date.now() - t) / 1000) + ' s', q.r ? `fixes ${q.r.fixes} worst ${q.r.worst} picture ${q.r.pic && q.r.pic.toFixed(2)}` : ''); }
  catch (e) { failed++; console.error(job.id, 'could not be checked:', String(e && e.message).split('\n')[0]); if (job.tries >= MAX_TRIES) await rpc('pg_um_judge', { p_sid: job.sid, p_ok: false, p_why: 'map' }); }
}
await browser.close(); process.exit(failed === jobs.length ? 1 : 0);
