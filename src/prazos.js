/**
 * Contagem de prazos (dias corridos ou úteis) com feriados nacionais e férias judiciais.
 * É um auxiliar: confirme sempre a contagem na lei e no processo concreto.
 * As datas são texto «AAAA-MM-DD» e as contas são feitas em UTC, sem surpresas de fusos horários ou horas de verão.
 */
const DAY = 86400000;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const fmt = (t) => new Date(t).toISOString().slice(0, 10);
const weekday = (t) => new Date(t).getUTCDay(); // 0 = domingo
const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export const weekdayName = (s) => WEEKDAYS[weekday(parse(s))];

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day);
}

const cache = new Map();
/** Feriados nacionais: Map «AAAA-MM-DD» → nome. */
export function holidays(year) {
  if (cache.has(year)) return cache.get(year);
  const p = easter(year);
  const fixed = [[1, 1, 'Ano Novo'], [4, 25, 'Dia da Liberdade'], [5, 1, 'Dia do Trabalhador'], [6, 10, 'Dia de Portugal'], [8, 15, 'Assunção de Nossa Senhora'],
    [10, 5, 'Implantação da República'], [11, 1, 'Todos os Santos'], [12, 1, 'Restauração da Independência'], [12, 8, 'Imaculada Conceição'], [12, 25, 'Natal']];
  const m = new Map(fixed.map(([mo, d, n]) => [fmt(Date.UTC(year, mo - 1, d)), n]));
  m.set(fmt(p - 2 * DAY), 'Sexta-feira Santa');
  m.set(fmt(p), 'Páscoa');
  m.set(fmt(p + 60 * DAY), 'Corpo de Deus');
  cache.set(year, m);
  return m;
}

export const holidayName = (s) => holidays(+s.slice(0, 4)).get(s) || '';

/** Férias judiciais: 22 de dezembro a 3 de janeiro, de Domingo de Ramos a segunda-feira de Páscoa, e 16 de julho a 31 de agosto. */
export function isFerias(s) {
  const t = parse(s), y = +s.slice(0, 4), p = easter(y);
  const inRange = (a, b) => t >= a && t <= b;
  return inRange(Date.UTC(y, 11, 22), Date.UTC(y, 11, 31)) || inRange(Date.UTC(y, 0, 1), Date.UTC(y, 0, 3)) ||
    inRange(p - 7 * DAY, p + DAY) || inRange(Date.UTC(y, 6, 16), Date.UTC(y, 7, 31));
}

export const isWeekend = (s) => [0, 6].includes(weekday(parse(s)));
export const isNonWorking = (s) => isWeekend(s) || !!holidayName(s);

/**
 * @param start   data do facto (o dia em que o prazo começa a contar é o seguinte)
 * @param n       número de dias
 * @param opts    business: só dias úteis; ferias: suspender nas férias judiciais; rollover: se acabar num dia não útil, passa ao seguinte
 */
export function countDeadline(start, n, { business = false, ferias = false, rollover = true } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || fmt(parse(start)) !== start) throw new Error('Indique uma data de início válida.');
  n = Math.floor(Number(n));
  if (!Number.isFinite(n) || n < 0 || n > 3650) throw new Error('Indique um número de dias entre 0 e 3650.');
  const notes = ['O dia do facto não conta: a contagem começa no dia seguinte.'];
  let useFerias = ferias;
  if (ferias && n >= 180) {
    useFerias = false;
    notes.push('Prazos de seis meses ou mais não se suspendem nas férias judiciais: a suspensão não foi aplicada.');
  }
  let t = parse(start), left = n, skippedFerias = 0, skippedNonWorking = 0;
  while (left > 0) {
    t += DAY;
    const s = fmt(t);
    if (useFerias && isFerias(s)) { skippedFerias++; continue; }
    if (business && isNonWorking(s)) { skippedNonWorking++; continue; }
    left--;
  }
  if (skippedFerias) notes.push(`${skippedFerias} dia(s) de férias judiciais não foram contados.`);
  if (skippedNonWorking) notes.push(`${skippedNonWorking} dia(s) não úteis (fins de semana e feriados) não foram contados.`);
  let rolled = 0;
  if (rollover) {
    while (isNonWorking(fmt(t)) || (useFerias && isFerias(fmt(t)))) { t += DAY; rolled++; }
    if (rolled) notes.push(`O último dia calhava num dia sem expediente; o prazo termina no primeiro dia útil seguinte (${rolled} dia(s) depois).`);
  }
  const date = fmt(t);
  return { date, weekday: weekdayName(date), notes, disclaimer: 'Auxiliar de contagem: confirme sempre na lei aplicável e no processo (por exemplo, atos urgentes, justo impedimento ou multa).' };
}
