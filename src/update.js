/** Verificação opcional de novas versões (só se o utilizador a ativar). Não instala nada sozinha. */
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
    pageUrl: r.html_url || '', installerUrl: asset?.browser_download_url || '', notes: String(r.body || '').slice(0, 800),
  };
}
