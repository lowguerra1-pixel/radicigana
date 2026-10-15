// Divisor do teste A/B (Hub Kaian Digital › Testes).
// Sem teste ligado no Hub, não faz nada: a página abre exatamente como sempre.
// Com teste ligado: sorteia a página do visitante, guarda num cookie e entrega a página escolhida
// no mesmo endereço, sem redirecionar. UTMs, fbclid, pixel, CAPI (Stape) e o src/sck da UTMIFY ficam intactos.
// A página vai junto no link da Lastlink (parâmetro vtid) e volta no webhook de cada venda.
// Qualquer erro aqui = página A normal (onError: bypass).

const HUB = 'https://esteiramineracao.netlify.app';
const ROBOS = /bot|crawl|spider|slurp|facebookexternalhit|facebot|meta-externalagent|preview|lighthouse|headless|pingdom|uptime|curl|wget|python|axios|node-fetch/i;
let cache = { em: 0, cfg: null };

async function lerConfig(host) {
  if (Date.now() - cache.em < 15000) return cache.cfg;
  try {
    const r = await fetch(`${HUB}/api/testes/publico/config?host=${encodeURIComponent(host)}`, { signal: AbortSignal.timeout(1200) });
    if (r.ok) cache = { em: Date.now(), cfg: await r.json() };
    else cache = { em: Date.now() - 10000, cfg: cache.cfg };
  } catch {
    cache = { em: Date.now() - 10000, cfg: cache.cfg }; // tenta de novo em 5 s; enquanto isso usa o último que deu certo
  }
  return cache.cfg;
}

// A página B mora numa pasta (ex.: /b/), mas é entregue no endereço raiz. Os caminhos relativos dela
// (css/, js/, images/) passam a apontar para a pasta, senão o navegador buscaria os arquivos da A.
const NAO_RELATIVO = /^(?:[a-z][a-z0-9+.-]*:|\/|#|\?|\{|\$)/i;
function absolutizar(html, pasta) {
  const fix = (u) => (!u || NAO_RELATIVO.test(u.trim()) ? u : pasta + u.trim().replace(/^\.\//, ''));
  return html
    .replace(/(\s(?:src|href|data-src|data-lazy-src|data-bg|data-background|poster|action)=)(["'])(.*?)\2/gi, (m, a, q, u) => a + q + fix(u) + q)
    .replace(/(\s(?:srcset|data-srcset|data-lazy-srcset)=)(["'])(.*?)\2/gi, (m, a, q, v) => a + q + v.split(',').map((p) => { const t = p.trim().split(/\s+/); t[0] = fix(t[0]); return t.join(' '); }).join(', ') + q)
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (m, q, u) => `url(${q}${fix(u)}${q})`);
}

function sortear(variantes) {
  const total = variantes.reduce((s, v) => s + v.peso, 0);
  let x = Math.random() * total;
  for (const v of variantes) { x -= v.peso; if (x < 0) return v; }
  return variantes[variantes.length - 1];
}

function enviar(evento) {
  const chave = Netlify.env.get('AB_CHAVE');
  if (!chave) return Promise.resolve();
  return fetch(`${HUB}/api/testes/publico/evento`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-ab-chave': chave }, body: JSON.stringify(evento), signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

// Script que vai nas duas páginas: marca os links da Lastlink com vtid e avisa os cliques no checkout.
function script(testeId, variante, contar) {
  const k = `ab-${testeId.toLowerCase().replace(/[^a-z0-9]/g, '')}-${variante}`;
  return `<script>(function(){try{var T=${JSON.stringify(testeId)},V=${JSON.stringify(variante)},K=${JSON.stringify(k)},C=${contar ? 1 : 0};
window.dataLayer=window.dataLayer||[];window.dataLayer.push({event:"ab_variante",ab_teste:T,ab_variante:V});
function ll(h){return /lastlink\\.com/i.test(h||"")}
function marca(a){try{if(!ll(a.getAttribute("href")))return;var u=new URL(a.href,location.href);if(u.searchParams.get("vtid")!==K){u.searchParams.set("vtid",K);a.href=u.toString()}}catch(e){}}
function todos(){var l=document.querySelectorAll("a[href]");for(var i=0;i<l.length;i++)marca(l[i])}
function idx(){var m=document.cookie.match(/(?:^|; )index=([^;]+)/);return m?decodeURIComponent(m[1]):""}
var foi={};
function avisa(t){if(!C||foi[t])return;foi[t]=1;try{if(t==="ic"){if(sessionStorage.getItem("kab_ic_"+T))return;sessionStorage.setItem("kab_ic_"+T,"1")}}catch(e){}try{var d=JSON.stringify({t:T,v:V,tipo:t,idx:idx()});if(navigator.sendBeacon)navigator.sendBeacon("/_ab/e",new Blob([d],{type:"application/json"}));else fetch("/_ab/e",{method:"POST",body:d,keepalive:true,headers:{"content-type":"application/json"}})}catch(e){}}
document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(a&&ll(a.getAttribute("href"))){marca(a);avisa("ic")}},true);
document.addEventListener("DOMContentLoaded",todos);
window.addEventListener("load",function(){todos();setTimeout(todos,1500);setTimeout(function(){if(idx())avisa("idx")},4000)});
}catch(e){}})();</script>`;
}

export default async (request, context) => {
  const url = new URL(request.url);

  // Eventos do navegador (clique no checkout, ID da Stape). Só repassa ao Hub o que bate com o cookie do visitante.
  if (url.pathname === '/_ab/e') {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const b = await request.json().catch(() => ({}));
    const cfg = await lerConfig(url.hostname);
    const v = cfg?.ativo && cfg.contar && cfg.id === b.t ? context.cookies.get('kab_' + cfg.id) : null;
    if (!v || v !== b.v) return new Response(null, { status: 204 });
    const idx = typeof b.idx === 'string' ? b.idx.slice(0, 120) : '';
    if (b.tipo === 'ic') {
      // Um clique no checkout por visitante.
      if (context.cookies.get('kab_ic_' + cfg.id)) { if (idx) context.waitUntil(enviar({ t: cfg.id, v, tipo: 'idx', idx })); }
      else {
        context.cookies.set({ name: 'kab_ic_' + cfg.id, value: '1', path: '/', expires: new Date(Date.now() + 90 * 864e5), sameSite: 'Lax', secure: true, httpOnly: true });
        context.waitUntil(enviar({ t: cfg.id, v, tipo: 'ic', idx }));
      }
    } else if (b.tipo === 'idx' && idx && context.cookies.get('kab_idx_' + cfg.id) !== idx) {
      context.cookies.set({ name: 'kab_idx_' + cfg.id, value: idx, path: '/', expires: new Date(Date.now() + 90 * 864e5), sameSite: 'Lax', secure: true, httpOnly: true });
      context.waitUntil(enviar({ t: cfg.id, v, tipo: 'idx', idx }));
    }
    return new Response(null, { status: 204 });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const cfg = await lerConfig(url.hostname);
  if (!cfg || !cfg.ativo || !Array.isArray(cfg.variantes) || !cfg.variantes.length) return; // sem teste: site normal

  const nomeCookie = 'kab_' + cfg.id;
  const robo = ROBOS.test(request.headers.get('user-agent') || '');
  const comPeso = cfg.variantes.filter((v) => v.peso > 0);
  const previa = cfg.variantes.find((v) => v.id === url.searchParams.get('ab_ver'));
  let escolhida = cfg.variantes.find((v) => v.id === context.cookies.get(nomeCookie) && v.peso > 0);
  let nova = false;
  if (previa) escolhida = previa;
  else if (!escolhida) {
    escolhida = robo ? cfg.variantes[0] : sortear(comPeso.length ? comPeso : cfg.variantes);
    nova = !robo && request.method === 'GET';
  }

  let resposta;
  if (escolhida.arquivo === '/' || !escolhida.arquivo) resposta = await context.next();
  else {
    // Outra página do mesmo site (ex.: /b/). O fetch abre direto o arquivo, sem passar de novo por aqui.
    const alvo = new URL(escolhida.arquivo.endsWith('/') ? escolhida.arquivo + 'index.html' : escolhida.arquivo, url.origin);
    resposta = await fetch(alvo, { headers: { 'user-agent': request.headers.get('user-agent') || '', accept: 'text/html' } });
    if (!resposta.ok) return; // página B fora do ar: abre a A
  }
  if (!(resposta.headers.get('content-type') || '').includes('text/html')) return;

  let html = await resposta.text();
  if (escolhida.arquivo && escolhida.arquivo !== '/') html = absolutizar(html, escolhida.arquivo.replace(/[^/]*$/, ''));
  const contar = cfg.contar && !robo && !previa;
  const pronto = html.includes('</head>') ? html.replace('</head>', script(cfg.id, escolhida.id, contar) + '</head>') : script(cfg.id, escolhida.id, contar) + html;
  const headers = new Headers(resposta.headers);
  ['content-length', 'content-encoding', 'etag', 'last-modified', 'age'].forEach((h) => headers.delete(h));
  headers.set('cache-control', 'private, no-store');
  headers.set('x-ab', `${cfg.id}-${escolhida.id}`);

  if (nova && cfg.contar) {
    context.cookies.set({ name: nomeCookie, value: escolhida.id, path: '/', expires: new Date(Date.now() + 90 * 864e5), sameSite: 'Lax', secure: true, httpOnly: true });
    context.waitUntil(enviar({ t: cfg.id, v: escolhida.id, tipo: 'visita' }));
  }
  return new Response(request.method === 'HEAD' ? null : pronto, { status: 200, headers });
};

export const config = { path: ['/', '/index.html', '/_ab/e'], onError: 'bypass' };
