/**
 * Testler için küçük PostgREST taklidi: Supabase istemcisinin (supabase-js) kullandığı REST çağrılarını yerel PostgreSQL'e çevirir.
 * Her istek ayrı bir psql sürecinde, ayrı bir veritabanı işleminde (transaction) çalışır; bu yüzden eşzamanlılık ve kilit davranışı
 * gerçek PostgreSQL ile sınanır. Yalnız 127.0.0.1 dinler; canlı Supabase'e bağlanmaz.
 *
 *   node tests/yardimci/postgrest-taklit.mjs <veritabani> <port>
 *   QA_PSQL, QA_PG_PORT, QA_PG_KULLANICI ortam değişkenleriyle yapılandırılır.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PSQL = process.env.QA_PSQL ?? 'C:/Program Files/PostgreSQL/18/bin/psql.exe';
const PG_PORT = process.env.QA_PG_PORT ?? '55439';
const PG_KULLANICI = process.env.QA_PG_KULLANICI ?? 'qa';
/** Bu anahtarı taşıyan istek sunucu yetkisiyle (service_role) çalışır; taşımayan istek "anon" rolüyle RLS'e tabidir */
export const TEST_ANAHTARI = 'yalniz-test-sunucu-anahtari';

export function psql(db, sql) {
  return new Promise((tamam, ret) => {
    const p = spawn(PSQL, ['-h', '127.0.0.1', '-p', PG_PORT, '-U', PG_KULLANICI, '-d', db, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], {
      env: { ...process.env, PGCLIENTENCODING: 'UTF8' }, windowsHide: true,
    });
    let out = '';
    let err = '';
    p.stdout.setEncoding('utf8').on('data', (x) => { out += x; });
    p.stderr.setEncoding('utf8').on('data', (x) => { err += x; });
    p.on('error', ret);
    p.on('close', (kod) => {
      if (kod === 0) return tamam(out.replace(/\r?\n$/, ''));
      const m = /(?:ERROR|FATAL):\s+([0-9A-Z]{5}):\s+([^\n\r]*)/.exec(err);
      ret(Object.assign(new Error(m?.[2] ?? err.trim()), { kod: m?.[1] ?? 'XX000' }));
    });
    p.stdin.end('\\set VERBOSITY verbose\n' + sql, 'utf8');
  });
}
const q = (v) => { if (v === null || v === undefined) return 'null'; let t; do { t = '$q' + randomBytes(4).toString('hex').replace(/^\d/, 'a') + '$'; } while (String(v).includes(t)); return t + String(v) + t; };
const ad = (x) => { if (!/^[a-z_][a-z0-9_]*$/.test(x)) throw Object.assign(new Error('geçersiz ad'), { kod: '42602' }); return '"' + x + '"'; };

export async function baslat(db, port, sorgu = psql) {
  const islevler = new Map();
  for (const r of JSON.parse(await sorgu(db, `select coalesce(jsonb_agg(jsonb_build_object('ad', p.proname, 'kume', p.proretset, 'tip', p.prorettype::regtype::text,
      'arg', coalesce(p.proargnames[1:p.pronargs], '{}'), 'argtip', (select coalesce(jsonb_agg(t::regtype::text order by o), '[]') from unnest(p.proargtypes::oid[]) with ordinality x(t, o)))), '[]')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public';`))) islevler.set(r.ad, r);
  const pk = JSON.parse(await sorgu(db, `select coalesce(jsonb_object_agg(t, k), '{}') from (select c.relname t, jsonb_agg(a.attname) k from pg_index i join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey) where n.nspname = 'public' and i.indisprimary group by 1) x;`));
  const tablolar = new Set(Object.keys(pk));
  const gecikme = { ms: 0 };
  const sayac = { istek: 0, hata: [] };
  let kapali; // test: sunucu hatası taklidi

  const kosul = (sp) => {
    const parcalar = [];
    for (const [k, v] of sp) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
      const m = /^(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|is|in)\.(.*)$/s.exec(v);
      if (!m) throw Object.assign(new Error('desteklenmeyen süzgeç ' + k + '=' + v), { kod: 'PGRST100' });
      const islec = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' }[m[2]];
      let ifade;
      if (m[2] === 'is') ifade = `${ad(k)} is ${['null', 'true', 'false'].includes(m[3]) ? m[3] : 'null'}`;
      else if (m[2] === 'in') ifade = `${ad(k)}::text in (${[...m[3].replace(/^\(|\)$/g, '').matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)].map((x) => q(x[1] !== undefined ? x[1].replace(/\\(.)/g, '$1') : x[2])).join(',') || 'null'})`;
      else ifade = `${ad(k)} ${islec} ${q(m[2].includes('like') ? m[3].replace(/\*/g, '%') : m[3])}`;
      parcalar.push(m[1] ? `not (${ifade})` : ifade);
    }
    return parcalar.length ? ' where ' + parcalar.join(' and ') : '';
  };
  const secim = (sp) => (sp.get('select') ?? '*').split(',').map((x) => (x.trim() === '*' ? '*' : ad(x.trim()))).join(', ');

  const sunucu = http.createServer(async (istek, yanit) => {
    const u = new URL(istek.url, 'http://127.0.0.1');
    const govde = await new Promise((t) => { const p = []; istek.on('data', (x) => p.push(x)).on('end', () => t(Buffer.concat(p).toString('utf8'))); });
    const gonder = (kod, veri, ek = {}) => { yanit.writeHead(kod, { 'content-type': 'application/json; charset=utf-8', ...ek }); yanit.end(istek.method === 'HEAD' || veri === undefined ? undefined : typeof veri === 'string' ? veri : JSON.stringify(veri)); };
    sayac.istek++;
    try {
      if (gecikme.ms) await new Promise((t) => setTimeout(t, gecikme.ms));
      if (kapali && kapali(u, istek)) return gonder(503, { code: 'QA503', message: 'veritabanı kapalı (test)' });
      if (u.pathname.startsWith('/storage/v1/')) {
        if (u.pathname.includes('/object/list/')) return gonder(200, []);
        return gonder(200, { Key: u.pathname, Id: 'qa' });
      }
      if (!u.pathname.startsWith('/rest/v1/')) return gonder(404, { message: 'yok' });
      const yol = u.pathname.slice('/rest/v1/'.length);
      const rol = istek.headers['x-sunucu-anahtari'] === TEST_ANAHTARI ? 'service_role' : 'anon';
      const basliklar = Object.fromEntries(Object.entries(istek.headers).filter(([k]) => k.startsWith('x-')));
      const on = `begin;\nset local role ${rol};\ndo $bas$ begin perform set_config('request.headers', ${q(JSON.stringify(basliklar))}, true); end $bas$;\n`;
      const calistir = (sql) => sorgu(db, on + sql + ';\ncommit;\n');
      if (yol.startsWith('rpc/')) {
        const f = islevler.get(yol.slice(4));
        if (!f) return gonder(404, { code: 'PGRST202', message: 'Could not find the function public.' + yol.slice(4) });
        const arg = govde ? JSON.parse(govde) : {};
        const yok = Object.keys(arg).find((k) => !f.arg.includes(k));
        if (yok) return gonder(404, { code: 'PGRST202', message: `Could not find the function public.${f.ad}(${Object.keys(arg).join(', ')})` });
        const args = Object.entries(arg).map(([k, v]) => {
          const tip = f.argtip[f.arg.indexOf(k)];
          if (v === null) return `${ad(k)} => null`;
          if (tip.endsWith('[]')) return `${ad(k)} => array(select jsonb_array_elements_text(${q(JSON.stringify(v))}::jsonb))::${tip}`;
          return `${ad(k)} => ${q(typeof v === 'object' || tip === 'jsonb' ? JSON.stringify(v) : v)}::${tip}`;
        }).join(', ');
        const cikti = await calistir(f.kume ? `select coalesce(jsonb_agg(to_jsonb(r)), '[]') from public.${ad(f.ad)}(${args}) r`
          : f.tip === 'void' ? `do $x$ begin null; end $x$; select public.${ad(f.ad)}(${args})` : `select coalesce(to_jsonb(public.${ad(f.ad)}(${args})), 'null'::jsonb)`);
        if (f.tip === 'void') return gonder(204);
        return gonder(200, cikti || 'null');
      }
      if (!tablolar.has(yol)) return gonder(404, { code: 'PGRST205', message: 'Could not find the table public.' + yol });
      // Gerçek Supabase PostgREST'te uygulama SUPABASE_KEY (anon JWT) ile bağlanır; anon rolünden REVOKE edilmiş tablo (ör. zamanlayici_ayari)
      // x-sunucu-anahtari başlığı taşısa bile PostgREST katmanında HTTP 401 (42501 permission denied) döndürür.
      const izin = istek.method === 'GET' || istek.method === 'HEAD' ? 'SELECT' : istek.method === 'POST' ? 'INSERT' : istek.method === 'PATCH' ? 'UPDATE' : 'DELETE';
      const anonIzinli = await sorgu(db, `select has_table_privilege('anon', 'public.' || ${q(ad(yol))}, ${q(izin)});`);
      if (anonIzinli !== 't') return gonder(401, { code: '42501', message: `permission denied for table ${yol}`, details: null, hint: null });
      const sp = u.searchParams;
      const tercih = istek.headers.prefer ?? '';
      const tek = (istek.headers.accept ?? '').includes('vnd.pgrst.object');
      if (istek.method === 'GET' || istek.method === 'HEAD') {
        const kos = kosul(sp);
        let sayi;
        if (tercih.includes('count=exact')) sayi = Number(await calistir(`select count(*) from public.${ad(yol)}${kos}`));
        if (istek.method === 'HEAD') return gonder(200, undefined, { 'content-range': `*/${sayi ?? '*'}` });
        const sirala = sp.get('order') ? ' order by ' + sp.get('order').split(',').map((x) => { const [k, ...y] = x.split('.'); return ad(k) + (y.includes('desc') ? ' desc' : '') + (y.includes('nullslast') ? ' nulls last' : y.includes('nullsfirst') ? ' nulls first' : ''); }).join(', ') : '';
        const sinir = sp.get('limit') ? ' limit ' + Number(sp.get('limit')) : '';
        const atla = sp.get('offset') ? ' offset ' + Number(sp.get('offset')) : '';
        const cikti = await calistir(`select coalesce(json_agg(r), '[]') from (select ${secim(sp)} from public.${ad(yol)}${kos}${sirala}${sinir}${atla}) r`);
        if (tek) {
          const liste = JSON.parse(cikti);
          if (liste.length !== 1) return gonder(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${liste.length} rows` });
          return gonder(200, liste[0]);
        }
        return gonder(200, cikti, sayi === undefined ? {} : { 'content-range': `0-*/${sayi}` });
      }
      const don = tercih.includes('return=representation') ? ` returning ${secim(sp)}` : '';
      const sar = (ifade) => (don ? `with r as (${ifade}${don}) select coalesce(json_agg(r), '[]') from r` : ifade);
      let ifade;
      if (istek.method === 'POST') {
        const liste = [].concat(JSON.parse(govde));
        const sutun = [...new Set(liste.flatMap((x) => Object.keys(x)))];
        const cakisma = (sp.get('on_conflict')?.split(',') ?? pk[yol]).map(ad).join(', ');
        const guncelle = sutun.filter((x) => !pk[yol].includes(x)).map((x) => `${ad(x)} = excluded.${ad(x)}`).join(', ');
        ifade = `insert into public.${ad(yol)} (${sutun.map(ad).join(', ')}) select ${sutun.map(ad).join(', ')} from jsonb_populate_recordset(null::public.${ad(yol)}, ${q(JSON.stringify(liste))}::jsonb)`
          + (tercih.includes('resolution=merge-duplicates') ? ` on conflict (${cakisma}) do ${guncelle ? 'update set ' + guncelle : 'nothing'}` : tercih.includes('resolution=ignore-duplicates') ? ` on conflict (${cakisma}) do nothing` : '');
      } else if (istek.method === 'PATCH') {
        const veri = JSON.parse(govde);
        ifade = `update public.${ad(yol)} set ${Object.keys(veri).map((k) => `${ad(k)} = (jsonb_populate_record(null::public.${ad(yol)}, ${q(JSON.stringify({ [k]: veri[k] }))}::jsonb)).${ad(k)}`).join(', ')}${kosul(sp)}`;
      } else if (istek.method === 'DELETE') {
        ifade = `delete from public.${ad(yol)}${kosul(sp)}`;
      } else return gonder(405, { message: 'yöntem' });
      const cikti = await calistir(sar(ifade));
      if (!don) return gonder(istek.method === 'POST' ? 201 : 204);
      const liste = JSON.parse(cikti || '[]');
      if (tek) return liste.length === 1 ? gonder(200, liste[0]) : gonder(406, { code: 'PGRST116', message: 'rows' });
      return gonder(istek.method === 'POST' ? 201 : 200, liste);
    } catch (e) {
      const kod = e.kod ?? 'XX000';
      sayac.hata.push(`${istek.method} ${u.pathname} ${kod} ${e.message}`);
      const http_ = /^PT\d{3}$/.test(kod) ? Number(kod.slice(2)) : kod === '42501' ? 403 : kod === '23505' || kod === '40001' ? 409 : kod === 'XX000' ? 500 : 400;
      gonder(http_, { code: kod, message: e.message, details: null, hint: null });
    }
  });
  await new Promise((t) => sunucu.listen(port, '127.0.0.1', t));
  return {
    url: `http://127.0.0.1:${sunucu.address().port}`, sayac, gecikme,
    boz: (fn) => { kapali = fn; },
    kapat: () => new Promise((t) => { sunucu.closeAllConnections?.(); sunucu.close(t); }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await baslat(process.argv[2], Number(process.argv[3] ?? 0));
  console.log(s.url);
}
