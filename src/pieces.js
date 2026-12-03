import { norm } from './util.js';

/** Número de processo («1356/19.7JAPRT», «293/26.3 PJPRT») nas primeiras linhas, escrito de forma uniforme. */
export const findProcess = (head) => {
  const m = /\b(\d{1,5}\/\d{2}\.\d)\s?((?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{2,8}(?:\.[A-Za-z0-9]{1,4})?)\b/.exec(head);
  return m ? (m[1] + m[2]).toUpperCase() : '';
};

/** Tipos de peça que o reconhecimento sabe distinguir (para o filtro da biblioteca). */
export const PIECE_TYPES = [
  'Requerimento de abertura de instrução', 'Acusação do Ministério Público', 'Despacho de arquivamento', 'Promoção do Ministério Público',
  'Despacho do Ministério Público', 'Despacho de pronúncia', 'Despacho de não pronúncia', 'Despacho de designação de data',
  'Contestação', 'Resposta ao recurso', 'Recurso', 'Petição inicial', 'Sentença',
];

/**
 * Peças do processo (penal e cível), reconhecidas pelo que o texto diz e não pelo nome do ficheiro.
 * Devolve {tipo, nature} ou null. O cabeçalho do Ministério Público só conta no topo da página.
 */
export function pieceKind(head) {
  const t = norm(head);
  const top = t.slice(0, 3500);
  if (/\b(requerer|requer|requerem)\b[\s\S]{0,400}?\babertura\s+(da\s+|de\s+)?instrucao/.test(t.slice(0, 1800)) || /requerimento de abertura de instrucao/.test(t.slice(0, 600))) return { tipo: 'Requerimento de abertura de instrução', nature: 'Peça processual' };
  if (/ministerio publico|\bdiap\b|procuradoria da republica|servicos do ministerio publico/.test(t.slice(0, 450))) {
    if (/deduz\w*\s+(a\s+)?acusacao|\bacusa\s+(em processo|para julgamento)|\bacusa-se\b|\bacuso\b|despacho de acusacao/.test(top)) return { tipo: 'Acusação do Ministério Público', nature: 'Peça processual' };
    if (/\barquiva-se\b|determin\w*\s+o\s+arquivamento|\barquivamento\b|arquivar\s+os\s+autos/.test(top)) return { tipo: 'Despacho de arquivamento', nature: 'Despacho' };
    if (/\bpromov\w*|\bpromocao\b/.test(t.slice(0, 1500))) return { tipo: 'Promoção do Ministério Público', nature: 'Peça processual' };
    return { tipo: 'Despacho do Ministério Público', nature: 'Despacho' };
  }
  // as peças seguintes só contam se o texto tiver ar de processo (um artigo sobre «a contestação» não é uma contestação)
  const procedural = /excelentissim|\bexm[oa]|meritissim|\bjuiz|\btribunal\b|\bprocesso n\b|\bproc\./.test(t.slice(0, 1500));
  if (/\bnao pronuncia\b/.test(t.slice(0, 1500)) && procedural) return { tipo: 'Despacho de não pronúncia', nature: 'Despacho' };
  if (/despacho de pronuncia|decisao instrutoria|\bpronuncia\b/.test(t.slice(0, 1500)) && procedural) return { tipo: 'Despacho de pronúncia', nature: 'Despacho' };
  if (/\bdesigno\b[\s\S]{0,60}\bdia\b[\s\S]{0,250}\b(julgamento|audiencia)\b|\bdesigna-se\b[\s\S]{0,60}\bdia\b[\s\S]{0,250}\b(julgamento|audiencia)\b/.test(t.slice(0, 2500))) return { tipo: 'Despacho de designação de data', nature: 'Despacho' };
  if (!procedural) return null;
  if (/resposta (ao|a) recurso|resposta as alegacoes|contra-?alegacoes/.test(t.slice(0, 1200))) return { tipo: 'Resposta ao recurso', nature: 'Peça processual' };
  if (/motivacao (do |de |ao )?recurso|alegacoes de recurso|vem interpor\b[\s\S]{0,40}\brecurso|interpor o presente recurso|\brecurso de apelacao\b|\bnao se conformando\b/.test(t.slice(0, 1500))) return { tipo: 'Recurso', nature: 'Peça processual' };
  if (/\bcontestacao\b/.test(t.slice(0, 600)) || /\bvem\b[\s\S]{0,40}\bcontestar\b|apresentar contestacao|\bcontesta\b[\s\S]{0,40}\bnos termos/.test(t.slice(0, 1500))) return { tipo: 'Contestação', nature: 'Peça processual' };
  if (/\bpeticao inicial\b/.test(t.slice(0, 800)) || /\bvem\b[\s\S]{0,40}\b(propor|intentar|instaurar)\b[\s\S]{0,60}\bacao\b/.test(t.slice(0, 2000))) return { tipo: 'Petição inicial', nature: 'Peça processual' };
  if (/\bsentenca\b/.test(t.slice(0, 400)) && /\b(julgo|julga-se|julgar)\b|\bdecido\b|\bdecisao\b/.test(t)) return { tipo: 'Sentença', nature: 'Sentença' };
  return null;
}
