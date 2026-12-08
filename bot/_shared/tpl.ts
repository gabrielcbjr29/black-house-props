// Padrão de mensagem do dono (texto + "entities" do Telegram: negrito, citação, link, emoji personalizado...).
// Cópia da tplApply da função canal (16/11), usada pelo bot do tipster (08/12) para a bet que o dono manda com print +
// link: todo link do post modelo (texto com link ou endereço escrito) vira o link trackeado. Offsets em UTF-16, como o
// Telegram (e o JavaScript) contam.
export type Ent = { type: string; offset: number; length: number; url?: string; custom_emoji_id?: string; language?: string };
const SEQ_RE = /\d{1,2}(?:\s*-\s*\d{1,2}){4,}/;
export function tplApply(tpl: { text: string; entities?: Ent[] }, v: { url: string; linkText: string; seq?: string; odd?: string; names?: string; rawUrls?: boolean }) {
  let text = tpl.text ?? '', ents: Ent[] = (tpl.entities ?? []).map(e => ({ ...e }));
  const repl = (start: number, end: number, str: string, add?: Ent) => {
    const d = str.length - (end - start);
    text = text.slice(0, start) + str + text.slice(end);
    ents = ents.flatMap(e => {
      const eEnd = e.offset + e.length;
      if (eEnd <= start) return [e];
      if (e.offset >= end) return [{ ...e, offset: e.offset + d }];
      if (e.offset <= start && eEnd >= end) return [{ ...e, length: e.length + d }];
      if (e.offset >= start && eEnd <= end) return e.type === 'custom_emoji' ? [] : [{ ...e, offset: start, length: str.length }];
      return [{ ...e, offset: Math.min(e.offset, start), length: Math.max(1, eEnd + d - Math.min(e.offset, start)) }];
    });
    if (add) ents.push({ ...add, offset: start, length: str.length });
  };
  const sub = (re: RegExp, str: string, add?: Ent) => { const m = re.exec(text); if (!m) return false; repl(m.index, m.index + m[0].length, str, add); return true; };
  if (v.seq != null && !sub(/\{SEQU[EÊ]NCIA\}|\{SEQ\}/i, v.seq || '—')) sub(SEQ_RE, v.seq || '—');
  if (v.odd) while (sub(/\{ODD\}/i, v.odd));
  if (v.names) while (sub(/\{JOGADORE?S?\}/i, v.names));
  let linked = false;
  // endereço escrito no texto (https://…): troca pelo link novo; a entity "url" acompanha o tamanho
  if (v.rawUrls) for (let pos = 0; ;) {
    const re = /https?:\/\/[^\s<>"]+/gi; re.lastIndex = pos; const m = re.exec(text); if (!m) break;
    repl(m.index, m.index + m[0].length, v.url); pos = m.index + v.url.length; linked = true;
  }
  for (const e of ents) if (e.type === 'text_link') { e.url = v.url; linked = true; }
  if (sub(/\{LINK\}/i, v.linkText, { type: 'text_link', offset: 0, length: 0, url: v.url })) linked = true;
  if (!linked) { const sep = text.trim() ? '\n\n' : ''; text = text.trim() ? text : ''; const start = text.length + sep.length; text += sep + v.linkText; ents.push({ type: 'text_link', offset: start, length: v.linkText.length, url: v.url }); }
  return { text, entities: ents.filter(e => e.length > 0 && e.offset >= 0 && e.offset + e.length <= text.length) };
}
