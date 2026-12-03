/** Leitura de mensagens do Outlook (.msg): texto, dados principais e anexos. */
import mod from '@kenjiuno/msgreader';
import { htmlToText } from './textconv.js';

const MsgReader = mod.default ?? mod;

// muitos e-mails (newsletters, por exemplo) só têm corpo em HTML: converte-o em texto
function bodyText(d) {
  const plain = String(d.body || '').replace(/\r\n/g, '\n').trim();
  if (plain) return plain;
  if (d.html?.length) {
    const raw = Buffer.from(d.html);
    let s = raw.toString('utf8');
    if (s.includes('�')) s = raw.toString('latin1'); // não era UTF-8
    const t = htmlToText(s).text;
    if (t) return t.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  return String(d.preview || '').trim();
}

export function parseMsg(buf) {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const reader = new MsgReader(ab);
  const d = reader.getFileData();
  if (d.error) throw new Error('mensagem inválida');
  const attachments = [];
  for (const a of d.attachments || []) {
    if (a.attachmentHidden) continue; // imagens embutidas no corpo (logótipos, assinaturas): não são anexos a guardar
    try {
      const f = reader.getAttachment(a);
      if (f?.content) attachments.push({ name: f.fileName || a.fileName || 'anexo', buffer: Buffer.from(f.content) });
    } catch { /* anexo ilegível: ignora */ }
  }
  const date = d.messageDeliveryTime || d.clientSubmitTime;
  return {
    subject: d.subject || '',
    from: d.senderName || d.senderEmail || '',
    to: (d.recipients || []).map((r) => r.name || r.email).filter(Boolean).join('; '),
    date: date && !isNaN(new Date(date)) ? new Date(date).toISOString().slice(0, 10) : '',
    text: bodyText(d),
    attachments,
  };
}
