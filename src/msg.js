/** Leitura de mensagens do Outlook (.msg): texto, dados principais e anexos. */
import mod from '@kenjiuno/msgreader';

const MsgReader = mod.default ?? mod;

export function parseMsg(buf) {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const reader = new MsgReader(ab);
  const d = reader.getFileData();
  if (d.error) throw new Error('mensagem inválida');
  const attachments = [];
  for (const a of d.attachments || []) {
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
    text: String(d.body || '').replace(/\r\n/g, '\n').trim(),
    attachments,
  };
}
