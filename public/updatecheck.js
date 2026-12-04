import { api, jsonOpts, confirmDlg, toast, getSettings } from './core.js';

/* Verificação de novas versões ao abrir a aplicação (só se estiver ligada em «Manutenção»).
   O resultado fica guardado enquanto a aplicação estiver aberta, para o painel inicial o mostrar sempre que se volta a ele. */
const KEY = 'jx.update';
let pending = null;

export function updateInfo() {
  if (pending) return pending;
  pending = (async () => {
    let s = {};
    try { s = await getSettings(); } catch { /* sem definições */ }
    if (!s.onlineUpdates) { sessionStorage.removeItem(KEY); return null; }
    try { const c = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (c) return c; } catch { /* sem cache */ }
    const info = await api('/update/check').catch(() => null);
    if (info) sessionStorage.setItem(KEY, JSON.stringify(info));
    return info;
  })();
  return pending;
}
/** Chamado quando a definição muda ou quando se procura à mão: o próximo painel volta a perguntar. */
export function forgetUpdate() { pending = null; sessionStorage.removeItem(KEY); }

/** Descarrega a versão nova e fecha a aplicação para o instalador abrir (pede confirmação). */
export async function installUpdate(info, btn) {
  if (!(await confirmDlg('Atualizar para a versão ' + info.latest + '?', 'A aplicação vai descarregar a atualização, fechar-se e abrir o instalador. Os seus documentos não são tocados. Guarde o que estiver a fazer.', 'Descarregar e instalar'))) return;
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'A descarregar…';
  try { await api('/update/install', jsonOpts('POST', {})); btn.textContent = 'A fechar para instalar…'; toast('Atualização descarregada. A aplicação vai fechar e o instalador vai abrir.'); }
  catch (e) { btn.disabled = false; btn.textContent = label; toast(e.message, true); }
}
