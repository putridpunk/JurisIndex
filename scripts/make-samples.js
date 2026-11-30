// Gera ficheiros de exemplo (PDF, DOCX, TXT) em ./samples para testes manuais e automáticos.
import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import { createCanvas } from '@napi-rs/canvas';

fs.mkdirSync('samples', { recursive: true });

function pdf(file, info, paragraphs) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ info });
    const s = fs.createWriteStream(file);
    doc.pipe(s);
    paragraphs.forEach((p, i) => doc.fontSize(i === 0 ? 18 : 11).text(p, { paragraphGap: 8 }));
    doc.end();
    s.on('finish', resolve);
  });
}

await pdf('samples/artigo-responsabilidade-civil.pdf', { Author: 'Maria Helena Antunes' }, [
  'A Responsabilidade Civil por Danos Causados por Inteligência Artificial',
  'Revista de Direito Civil, 2023',
  'Autor: Maria Helena Antunes',
  'Resumo',
  'O presente artigo analisa o regime da responsabilidade civil extracontratual aplicável aos danos causados por sistemas de inteligência artificial, discutindo a insuficiência do artigo 483.º do Código Civil e a necessidade de uma presunção de culpa do operador.',
  'Palavras-chave: responsabilidade civil, inteligência artificial, presunção de culpa, nexo de causalidade',
  'Introdução',
  'A responsabilidade civil constitui um dos pilares do direito privado. A causalidade algorítmica coloca desafios inéditos ao lesado, que dificilmente consegue provar a culpa do operador.',
]);

await pdf('samples/acordao-stj.pdf', {}, [
  'Acórdão do Supremo Tribunal de Justiça',
  'Processo n.º 1234/19.2T8LSB.L1.S1',
  'Relator: Conselheiro José Ferreira',
  'Data: 14 de março de 2021',
  'Sumário: I – A cláusula penal manifestamente excessiva pode ser reduzida equitativamente pelo tribunal, nos termos do artigo 812.º do Código Civil. II – A redução opera mesmo oficiosamente.',
]);

await Packer.toBuffer(
  new Document({
    creator: 'Ricardo Matos',
    title: 'Parecer sobre Proteção de Dados em Contexto Laboral',
    sections: [{
      children: [
        new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun('Parecer sobre Proteção de Dados em Contexto Laboral')] }),
        new Paragraph('Parecer n.º 12/2022 · 5 de maio de 2022'),
        new Paragraph('Resumo'),
        new Paragraph('Analisa-se a licitude da videovigilância no local de trabalho à luz do RGPD e do Código do Trabalho, concluindo pela necessidade de avaliação de impacto prévia.'),
        new Paragraph('Palavras-chave: RGPD; videovigilância; trabalhador; consentimento'),
        new Paragraph('A utilização de câmaras de vigilância pelo empregador está sujeita ao princípio da proporcionalidade.'),
      ],
    }],
  }),
).then((b) => fs.writeFileSync('samples/parecer-rgpd-trabalho.docx', b));

fs.writeFileSync(
  'samples/decreto-lei-exemplo.txt',
  'Decreto-Lei n.º 47344/1966\nDiário da República, 25 de novembro de 1966\nCódigo Civil\nArtigo 1.º\nObjeto\nO presente diploma aprova o Código Civil. Legislação básica de direito privado, obrigações e contratos.\n',
  'utf8',
);
// PDF "digitalizado": só imagens, sem texto selecionável (para testar o OCR)
{
  const c = createCanvas(1240, 900);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1240, 900); g.fillStyle = '#000'; g.font = '46px sans-serif';
  ['Acórdão do Tribunal da Relação de Lisboa', 'A prescrição das dívidas tributárias', 'interrompe-se com a citação do devedor.'].forEach((t, i) => g.fillText(t, 60, 120 + i * 90));
  await new Promise((resolve) => {
    const doc = new PDFDocument({ size: [620, 450] });
    const s = fs.createWriteStream('samples/digitalizado.pdf');
    doc.pipe(s);
    doc.image(c.toBuffer('image/png'), 0, 0, { width: 620 });
    doc.end();
    s.on('finish', resolve);
  });
}
console.log('samples/ gerados');
