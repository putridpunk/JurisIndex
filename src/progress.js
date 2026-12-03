/** Progresso da leitura de ficheiros em curso (página X de Y), para o ecrã o mostrar enquanto o servidor trabalha. */
const map = new Map();
const ID = /^[a-f0-9]{16,32}$/;
const TTL = 10 * 60_000;

/** O identificador vem do browser no cabeçalho x-progress-id; vazio se não existir ou for inválido. */
export const progressId = (req) => {
  const v = String(req.headers['x-progress-id'] || '');
  return ID.test(v) ? v : '';
};
export const validProgressId = (v) => ID.test(String(v));

export function setProgress(id, p) {
  if (!id) return;
  const now = Date.now();
  if (map.size > 200) for (const [k, v] of map) if (now - v.at > TTL) map.delete(k);
  map.set(id, { ...p, at: now });
}
export const getProgress = (id) => {
  const v = map.get(id);
  if (!v) return {};
  const { at, ...rest } = v;
  return rest;
};
export const clearProgress = (id) => { if (id) map.delete(id); };
