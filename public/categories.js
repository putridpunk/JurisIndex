/**
 * Categorias dos realces e excertos. Cada categoria tem uma cor, e a cor continua a ser o que fica guardado
 * (por isso os realces antigos mantêm-se: sem cor, são «facto»).
 */
export const CATS = { amarelo: 'Facto', verde: 'Direito', azul: 'Citação', rosa: 'A contestar' };
export const catOf = (color) => (CATS[color] ? color : 'amarelo');
export const catLabel = (color) => CATS[catOf(color)];
/** Opções de um seletor de categoria (`selected`: cor atual). */
export const catOptions = (selected = 'amarelo') => Object.entries(CATS).map(([c, l]) => `<option value="${c}" ${c === catOf(selected) ? 'selected' : ''}>${l}</option>`).join('');
/** Etiqueta pequena com a cor da categoria. */
export const catChip = (color) => `<span class="cat cat-${catOf(color)}">${catLabel(color)}</span>`;
