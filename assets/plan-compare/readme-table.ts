import { readFileSync, writeFileSync } from 'node:fs';
import { PLAN_GROUPS, PLAN_TABLE } from '../../src/data/entitlement';
import { PLAN_GROUP_TEXT_PACK, PLAN_TEXT_PACK } from '../../src/i18n/plan';

type Loc = 'zh' | 'zh-TW' | 'en' | 'ja' | 'de' | 'fr' | 'es' | 'pt';

/* 只重排非中文表：中文 README 的表手工润色过，留着手改。 */
const targets: Array<{ file: string; loc: Loc }> = [
  { file: 'README.zh-TW.md', loc: 'zh-TW' },
  { file: 'README.ja.md', loc: 'ja' },
  { file: 'README.de.md', loc: 'de' },
  { file: 'README.fr.md', loc: 'fr' },
  { file: 'README.es.md', loc: 'es' },
  { file: 'README.pt.md', loc: 'pt' },
];

/* README.md 是多语言合订本：按表头认出是哪一段 */
const headToLoc: Array<{ test: RegExp; loc: Loc }> = [
  { test: /^\| Group \| Feature \| Free \| Pro \|$/, loc: 'en' },
  { test: /^\| 類別 \| 功能 \| 基礎版 \| 高級版 \|$/, loc: 'zh-TW' },
  { test: /^\| 区分 \| 機能 \|/, loc: 'ja' },
  { test: /^\| Bereich \| Funktion \|/, loc: 'de' },
  { test: /^\| Catégorie \| Fonction \|/, loc: 'fr' },
  { test: /^\| Categoría \| Función \|/, loc: 'es' },
  { test: /^\| Categoria \| Recurso \|/, loc: 'pt' },
];

/* 繁中表里原有的教程链接，重排时按行挂回去 */
const zwLinks: Record<string, string> = {
  clipEpub: ' · [看教學](https://www.bilibili.com/video/BV1h3WB6XEL4)',
  kb: ' · [看教學](https://www.bilibili.com/video/BV1bR4s6dEjH)',
};
const zwGroupLinks: Record<string, string> = {
  ai: ' · [看教學](https://www.bilibili.com/video/BV1BNsz6zEBx)',
  voice: ' · [看教學](https://www.bilibili.com/video/BV17psV6wEP7)',
};

/* 表下那条「一部分功能只有 Pro 能导出图」的旧注释：现在没有半勾行，删掉 */
const staleNote = /「一部」|Partly|Teilweise|Partiellement|Parcialmente/;

const cell = (v: string) => (v === 'yes' ? '✓' : v === 'part' ? '◐' : '—');

function tableFor(loc: Loc): string[] {
  const out: string[] = [];
  for (const g of PLAN_GROUPS) {
    const gname = PLAN_GROUP_TEXT_PACK[g.key][loc];
    const glink = loc === 'zh-TW' ? (zwGroupLinks[g.key] ?? '') : '';
    g.rows.forEach((k, i) => {
      const r = PLAN_TABLE.find((x) => x.key === k);
      if (!r) throw new Error(`PLAN_TABLE 缺行 ${k}`);
      const name = PLAN_TEXT_PACK[k][loc] + (loc === 'zh-TW' ? (zwLinks[k] ?? '') : '');
      const cat = i === 0 ? `**${gname}**${glink}` : '';
      out.push(`| ${cat} | ${name} | ${cell(r.free)} | ${cell(r.pro)} |`);
    });
  }
  return out;
}

/* 单表 README.xx.md：换掉第一张表的数据行 */
for (const t of targets) {
  const raw = readFileSync(t.file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  const head = lines.findIndex((l) => l.startsWith('|'));
  if (head < 0) throw new Error(`${t.file} 里没有表格`);
  let end = head;
  while (end + 1 < lines.length && lines[end + 1].startsWith('|')) end++;
  const body = tableFor(t.loc);
  const next = [...lines.slice(0, head + 2), ...body, ...lines.slice(end + 1)];
  const cleaned = next.filter((l) => !staleNote.test(l));
  writeFileSync(t.file, cleaned.join(eol), 'utf8');
  process.stdout.write(`${t.file} ${t.loc}: ${body.length} 行\n`);
}

/* README.md：多张表，从下往上换，避免行号漂移 */
{
  const file = 'README.md';
  const raw = readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  let lines = raw.split(/\r?\n/);
  lines = lines.filter((l) => !staleNote.test(l));

  const blocks: Array<{ head: number; end: number; loc: Loc }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('|')) continue;
    const hit = headToLoc.find((h) => h.test.test(lines[i]));
    if (!hit) continue;
    let end = i;
    while (end + 1 < lines.length && lines[end + 1].startsWith('|')) end++;
    blocks.push({ head: i, end, loc: hit.loc });
  }
  if (blocks.length !== headToLoc.length) {
    throw new Error(`README.md 只认出 ${blocks.length} 张表，期望 ${headToLoc.length}`);
  }
  for (const b of blocks.reverse()) {
    lines = [...lines.slice(0, b.head + 2), ...tableFor(b.loc), ...lines.slice(b.end + 1)];
  }
  writeFileSync(file, lines.join(eol), 'utf8');
  process.stdout.write(`${file}: ${blocks.length} 张表重排\n`);
}
