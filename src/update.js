/** Verificação opcional de novas versões (só se o utilizador a ativar). Só instala depois de a pessoa confirmar. */
export const REPO = 'putridpunk/JurisIndex';

const nums = (v) => String(v).replace(/^v/i, '').split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
/** Devolve >0 se a for mais recente do que b. */
export function compareVersions(a, b) {
  const x = nums(a), y = nums(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

export async function checkUpdate(current, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { 'user-agent': `JurisIndex/${current} (biblioteca pessoal)`, accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error('Não foi possível verificar novas versões. Confirme a ligação à internet.');
  }
  if (res.status === 404) return { current, latest: null, newer: false, message: 'Ainda não há versões publicadas.' };
  if (!res.ok) throw new Error('O serviço de versões não respondeu. Tente mais tarde.');
  const r = await res.json();
  const latest = String(r.tag_name || '').replace(/^v/i, '');
  const asset = (r.assets || []).find((a) => /^JurisIndex-Setup-.*\.exe$/i.test(a.name));
  return {
    current, latest, newer: !!latest && compareVersions(latest, current) > 0,
    pageUrl: r.html_url || '', installerUrl: asset?.browser_download_url || '', installerSha256: String(asset?.digest || '').replace(/^sha256:/i, ''), notes: String(r.body || '').slice(0, 800),
  };
}

/* ---------- descarregar o instalador (só depois de o utilizador confirmar) ---------- */
const HOST_OK = (h) => h === 'github.com' || h.endsWith('.githubusercontent.com');
const MAX_INSTALLER = 400 * 1024 * 1024;

/** Valida o endereço do instalador: só HTTPS e só do GitHub. */
export function installerUrlOk(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && HOST_OK(x.hostname) && /\.exe$/i.test(x.pathname); } catch { return false; }
}

/**
 * Descarrega o instalador para `dest` e confere o SHA-256 publicado pelo GitHub.
 * Sem esse valor não se instala nada: nesse caso a pessoa descarrega manualmente na página da versão.
 */
export async function downloadInstaller({ url, sha256, dest, fetchImpl = fetch, fsImpl }) {
  const { createWriteStream } = fsImpl ?? (await import('node:fs'));
  const { createHash } = await import('node:crypto');
  const { Readable } = await import('node:stream');
  const { pipeline } = await import('node:stream/promises');
  if (!installerUrlOk(url)) throw new Error('O endereço do instalador não é de confiança.');
  if (!/^[a-f0-9]{64}$/i.test(sha256 || '')) throw new Error('A versão não traz uma soma de verificação: descarregue-a manualmente na página da versão.');
  let res;
  try { res = await fetchImpl(url, { headers: { 'user-agent': 'JurisIndex' }, redirect: 'follow', signal: AbortSignal.timeout(10 * 60_000) }); } catch { throw new Error('Não foi possível descarregar o instalador. Confirme a ligação à internet.'); }
  if (!res.ok || !res.body) throw new Error('O descarregamento falhou. Tente mais tarde.');
  if (res.url && !installerUrlOk(res.url) && !HOST_OK(new URL(res.url).hostname)) throw new Error('O descarregamento foi redirecionado para um endereço que não é de confiança.');
  const hash = createHash('sha256');
  let size = 0;
  const counter = async function* (src) { for await (const chunk of src) { size += chunk.length; if (size > MAX_INSTALLER) throw new Error('O ficheiro é maior do que o esperado.'); hash.update(chunk); yield chunk; } };
  await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(dest));
  if (hash.digest('hex') !== sha256.toLowerCase()) throw new Error('O ficheiro descarregado não corresponde à soma de verificação. Foi rejeitado.');
  return { size };
}
