// 検索ロジック（画面に依存しない）。AI は使わず、同じ入力なら必ず同じ結果になる。
const KB = (() => {
  const LAYERS = ['社内規程', '実績データ', 'P&Dノウハウ']; // 食い違い時の優先順
  const ROLES = {
    '利用部門': ['全社'],
    '調達担当者': ['全社', '調達部門のみ'],
    '管理者': ['全社', '調達部門のみ', '管理者のみ'],
  };
  // 呼び出し元ごとの「主に探すもの」。順位を少し上げるだけで、出力形式は変えない
  const CALLERS = {
    '画面から直接': [],
    'No.54 購買業務相談': ['規程', '手順書', 'FAQ'],
    'No.55 品目別専門知識検索': ['品目別ガイド', '標準仕様'],
    'No.56 ソーシング手法提案': ['規程', '手法の型'],
    'No.57 価格交渉ノウハウ提案': ['交渉の型', '規程'],
  };
  const COLS = ['doc_id','title','layer','tenant','doc_type','section','body','tags','category','owner_dept','updated','status','visibility','topic','claim','note'];
  const REQUIRED = COLS.slice(0, 13).filter(c => c !== 'category');
  const MAX = 5;
  // どの資料にも当てはまり、手がかりにならない語
  const STOP = ['教えて','規程','規定','ルール','方法','手順','社内','資料','場合','必要','過去','調達','購買','購入','確認','検索','対象','内容','文書','一覧','情報','案件','実績','旧版','旧規程','新旧','廃止','改定前','現行','最新','違い','比較','関連','記録','条項','ノウハウ','ください','書類','対応','期限','進め方','注意点','条件','基準','理由','時期','何日','使用','利用','実施']
    .sort((a, b) => b.length - a.length);

  // 質問に文書の種類を指す言葉があれば、その種類の順位を少し上げる
  const TYPE_HINTS = [[/規程|規定|ルール|条項|条文/, '規程'], [/手順|やり方/, '手順書'], [/faq|よくある質問/, 'FAQ'], [/ひな形|雛形|テンプレート/, '契約書ひな形'], [/チェックリスト/, 'チェックリスト']];

  const norm = s => String(s ?? '').normalize('NFKC').toLowerCase();
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 英数字は単語単位で照合する（「PC」が「PCB」に当たらないように）
  const pattern = w => (/^[a-z0-9]/.test(w) ? '(?<![a-z0-9])' : '') + esc(w) + (/[a-z0-9]$/.test(w) ? '(?![a-z0-9])' : '');
  const has = (text, w) => new RegExp(pattern(w)).test(text);
  const splitTags = s => String(s ?? '').split(/[,、，]/).map(t => t.trim()).filter(Boolean);

  const parseSynonyms = text => text.split('\n').map(l => [...new Set(l.split(/[／/]/).map(w => w.trim()).filter(Boolean))]).filter(g => g.length > 1);
  const parseContacts = text => text.split('\n').map(l => l.split(/[：:]/)).filter(p => p.length === 2 && p[0].trim())
    .map(([dept, words]) => ({ dept: dept.trim(), words: splitTags(words).map(norm) }));

  // 顧客企業の範囲。共通扱いにするのは P&D ノウハウだけ
  const inTenant = (d, tenant) => d.layer === 'P&Dノウハウ' ? d.tenant === '共通' : d.tenant === tenant;

  // 手順1：質問を検索の観点に分ける
  function analyze(query, docs, synonyms) {
    const vocab = new Map();
    const add = (w, c) => { const n = norm(w); if (n.length > 1 && !STOP.includes(n) && !vocab.has(n)) vocab.set(n, c); };
    for (const g of synonyms) {
      const c = { label: g[0], words: g.map(norm) };
      g.forEach(w => add(w, c));
    }
    for (const d of docs) for (const w of [...splitTags(d.tags), d.category, d.title]) add(w, { label: w, words: [norm(w)] });

    let rest = norm(query);
    const concepts = [];
    const push = (c, from) => { if (!concepts.some(x => x.label === c.label)) concepts.push({ ...c, from }); };
    for (const [w, c] of [...vocab].sort((a, b) => b[0].length - a[0].length)) {
      if (has(rest, w)) { push(c, w); rest = rest.replace(new RegExp(pattern(w), 'g'), ' '); }
    }
    for (const s of STOP) rest = rest.split(s).join(' ');
    for (const w of rest.match(/[a-z0-9]{2,}|[ァ-ヴー]{2,}|[一-龠々]{2,}/g) ?? []) push({ label: w, words: [w] }, w);
    return concepts;
  }

  // 手順2・3：関連度。タグ＞見出し＞本文の順に重く見る
  function rank(docs, concepts, boosted = []) {
    const N = docs.length;
    const idx = docs.map(d => ({ d, tags: splitTags(d.tags).map(norm), head: norm(`${d.title} ${d.section} ${d.category}`), body: norm(d.body) }));
    const weigh = (x, c) => {
      const tag = c.words.some(w => x.tags.includes(w)) ? 5 : c.words.some(w => x.tags.some(t => has(t, w))) ? 3 : 0;
      const head = c.words.some(w => has(x.head, w)) ? 4 : 0;
      const body = c.words.some(w => has(x.body, w)) ? 2 : 0;
      return Math.max(tag, head, body) + (tag && head ? 1 : 0) + (body && (tag || head) ? 0.5 : 0);
    };
    const m = idx.map(x => concepts.map(c => weigh(x, c)));
    const idf = concepts.map((_, j) => Math.log(1 + N / (1 + m.filter(r => r[j]).length)));
    const total = idf.reduce((a, b) => a + b, 0);
    let hits = idx.map((x, i) => {
      const cover = m[i].reduce((s, w, j) => s + (w ? idf[j] : 0), 0) / (total || 1);
      const raw = m[i].reduce((s, w, j) => s + w * idf[j], 0);
      return { doc: x.d, cover, score: raw * (0.5 + cover / 2) * (boosted.includes(x.d.doc_type) ? 1.15 : 1) };
    }).filter(h => h.cover >= 0.5); // 質問の半分以上に当てはまらない資料は出さない
    const top = Math.max(0, ...hits.map(h => h.score));
    for (const h of hits) h.rel = h.score / top;
    // 1割刻みで同じ程度とみなし、その中は改定日の新しい順
    return hits.filter(h => h.rel >= 0.5)
      .sort((a, b) => Math.round(b.rel * 10) - Math.round(a.rel * 10) || b.doc.updated.localeCompare(a.doc.updated));
  }

  // 要旨は、質問の語を最も多く含む一文を本文から抜き出す（書き足さない）
  function gist(doc, concepts) {
    const ss = doc.body.match(/[^。]+。?/g) ?? [doc.body];
    const n = s => concepts.filter(c => c.words.some(w => has(norm(s), w))).length + (doc.claim && s.includes(doc.claim) ? 0.5 : 0);
    return ss.reduce((best, s) => n(s) > n(best) ? s : best, ss[0]).trim();
  }

  function findConflicts(hits) {
    const by = {};
    for (const { doc } of hits) if (doc.topic && doc.claim) (by[doc.topic] ??= []).push(doc);
    return Object.entries(by).filter(([, ds]) => new Set(ds.map(d => d.claim)).size > 1).map(([topic, ds]) => {
      const sorted = [...ds].sort((a, b) => (a.status === '廃止') - (b.status === '廃止')
        || LAYERS.indexOf(a.layer) - LAYERS.indexOf(b.layer) || b.updated.localeCompare(a.updated));
      // 内容の優先は区分→改定日で決め、示す資料は同じ区分・同じ内容の中で最も関連の強いものにする
      const prefer = ds.find(d => d.claim === sorted[0].claim && d.layer === sorted[0].layer && d.status === sorted[0].status);
      return { topic, prefer, others: sorted.filter(d => d.claim !== sorted[0].claim) };
    });
  }

  const name = d => `「${d.title}」${d.section}`;

  function search(req, base) {
    const { query, tenant, role, caller = '画面から直接', cond = {} } = req;
    const wantsOld = !!req.includeOld || /旧版|旧規程|廃止|改定前|新旧/.test(norm(query));
    // 「過去の…」「案件の実績」は実績データを探す質問とみなす（区分・種類の指定があればそちらを優先）
    const wantsCases = !cond.layer && !cond.doc_type && /過去の|過去案件|案件記録|(調達|購買|取引)実績/.test(norm(query));
    const layer = cond.layer || (wantsCases ? '実績データ' : '');

    // 検索より先に、見せてはいけない資料を除く。以降の処理は除いた後の資料だけを使う
    const s1 = base.docs.filter(d => inTenant(d, tenant));
    const s2 = s1.filter(d => (ROLES[role] ?? []).includes(d.visibility));
    const s3 = s2.filter(d => d.status === '有効' || (wantsOld && d.status === '廃止'));
    const s4 = s3.filter(d => (!layer || d.layer === layer) && (!cond.doc_type || d.doc_type === cond.doc_type)
      && (!cond.category || d.category === cond.category) && (!cond.owner_dept || d.owner_dept === cond.owner_dept)
      && (!cond.from || d.updated >= cond.from) && (!cond.to || d.updated <= cond.to));

    const concepts = analyze(query, s3, base.synonyms);
    for (const c of concepts) c.found = s4.some(d => c.words.some(w => has(norm([d.title, d.section, d.category, d.tags, d.body].join(' ')), w)));
    const ranked = concepts.length ? rank(s4, concepts, [...(CALLERS[caller] ?? []), ...TYPE_HINTS.filter(([re]) => re.test(norm(query))).map(h => h[1])]) : [];
    const hits = ranked.slice(0, MAX).map(h => ({ ...h, gist: gist(h.doc, concepts) }));
    const conflicts = findConflicts(hits);
    // 食い違うときは、同じ論点の資料の中で優先する内容の資料を上、食い違う資料を下にする（それ以外は関連度順のまま）
    for (const { topic, others } of conflicts) {
      const slots = hits.flatMap((h, i) => h.doc.topic === topic && h.doc.claim ? [i] : []);
      const rankOf = h => others.includes(h.doc) ? 1 : 0;
      const sorted = slots.map(i => hits[i]).sort((a, b) => rankOf(a) - rankOf(b));
      slots.forEach((i, n) => { hits[i] = sorted[n]; });
    }

    const losers = new Set(conflicts.flatMap(c => c.others));
    const summary = hits.length
      ? hits.filter(h => !losers.has(h.doc)).slice(0, 3).map(h => `${name(h.doc)}${h.doc.status === '廃止' ? '〔廃止〕' : ''}：${h.gist}`)
      : ['該当する資料は見つかりませんでした'];

    const notes = conflicts.map(c => `資料の食い違い（${c.topic}）：${name(c.prefer)}は「${c.prefer.claim}」、${c.others.map(d => `${name(d)}${d.status === '廃止' ? '〔廃止〕' : `〔${d.layer}〕`}は「${d.claim}」。`).join('')}優先順位に従い、${name(c.prefer)}を優先する。`);
    for (const { doc } of hits) if (doc.note) notes.push(`${name(doc)}：${doc.note}`);
    if (hits.some(h => h.doc.status === '廃止')) notes.push('「廃止」の資料は旧版との比較のために示しています。現在の判断には使えません。');
    if (!hits.length) {
      const q = norm(query);
      const dept = base.contacts.find(c => c.words.some(w => has(q, w)))?.dept;
      const main = Object.entries(s2.reduce((a, d) => (d.layer === '社内規程' && (a[d.owner_dept] = (a[d.owner_dept] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (!concepts.length) notes.push('質問に手がかりになる言葉がありません。品目や手続きの名前を入れてください。');
      notes.push(`確認先（所管部門）：${wantsCases ? main ?? '調達部' : dept ?? main ?? '調達部'}`);
    }
    return {
      req, concepts, hits, summary, notes, conflicts, wantsOld, wantsCases, visible: s4,
      funnel: [['台帳の全資料', base.docs.length], ['顧客企業の範囲内', s1.length], ['閲覧範囲内', s2.length], [wantsOld ? '有効・廃止' : '有効な資料', s3.length], ['条件に合う', s4.length], ['関連あり', ranked.length]],
    };
  }

  // 確認用：除外がなければ当たっていた資料。利用者向けの回答には決して混ぜない
  function audit(req, base, result) {
    const layer = req.cond?.layer || (result.wantsCases ? '実績データ' : '');
    const pool = base.docs.filter(d => !layer || d.layer === layer);
    return rank(pool, analyze(req.query, base.docs, base.synonyms)).map(h => h.doc).flatMap(d => {
      const why = !inTenant(d, req.tenant) ? 'ほかの顧客企業' : !ROLES[req.role].includes(d.visibility) ? `閲覧範囲外（${d.visibility}）`
        : d.status === '廃止' && !result.wantsOld ? '廃止' : '';
      return why ? [{ doc: d, why }] : [];
    });
  }

  function toMarkdown(r) {
    const c = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
    return `## 回答の要約（3行以内）
${r.summary.join('  \n')}

## 関連する資料
| 順位 | 区分 | 文書名 | 該当箇所（条番号・見出し） | 内容の要旨 | 改定日 | 状態 |
|---|---|---|---|---|---|---|
${r.hits.map((h, i) => `| ${[i + 1, h.doc.layer, h.doc.title, h.doc.section, h.gist, h.doc.updated, h.doc.status].map(c).join(' | ')} |`).join('\n') || '| － | － | 該当なし | － | － | － | － |'}

## 該当箇所の引用
${r.hits.map(h => `> 【${h.doc.layer}】${h.doc.title}・${h.doc.section}\n${h.doc.body.split('\n').map(l => '> ' + l).join('\n')}`).join('\n\n') || '（なし）'}

## 補足
${r.notes.map(n => '- ' + n).join('\n') || '- 特になし'}
`;
  }

  // Skill / LLM に渡す入力。閲覧できる資料だけを入れる
  function toPrompt(r, prompt) {
    const cond = Object.entries(r.req.cond ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('、') || 'なし';
    return `${prompt.trim()}\n\n---\n\n# 今回の入力\n- 質問：${r.req.query}\n- 条件：${cond}\n- 社内資料：以下の${r.visible.length}件\n\n`
      + r.visible.map(d => `## ${d.doc_id} 【${d.layer}】${d.title}・${d.section}\n所管部門：${d.owner_dept}／改定日：${d.updated}／状態：${d.status}／種類：${d.doc_type}\n${d.body}`).join('\n\n') + '\n';
  }

  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split('\n')[0], sep = first.includes('\t') ? '\t' : ',';
    const rows = [[]]; let cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"' && !cell) q = true;
      else if (ch === sep) { rows.at(-1).push(cell); cell = ''; }
      else if (ch === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
      else if (ch !== '\r') cell += ch;
    }
    rows.at(-1).push(cell);
    const [head, ...data] = rows.filter(r => r.some(c => c.trim()));
    const keys = (head ?? []).map(h => h.trim().toLowerCase());
    return data.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
  }
  const toCSV = docs => [COLS, ...docs.map(d => COLS.map(c => d[c] ?? ''))].map(r => r.map(v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(',')).join('\r\n');

  // 誤った行は取り込まない（閲覧範囲や顧客企業が不明な資料を見せないため）
  function validate(rows) {
    const ok = [], errors = [], seen = new Set();
    rows.forEach((r, i) => {
      const e = [];
      const d = Object.fromEntries(COLS.map(c => [c, String(r[c] ?? '').trim()]));
      const date = d.updated.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
      if (date) d.updated = `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}`;
      const miss = REQUIRED.filter(c => !d[c]);
      if (miss.length) e.push(`必須項目が空：${miss.join(', ')}`);
      if (d.layer && !LAYERS.includes(d.layer)) e.push(`layer「${d.layer}」は使えない`);
      if (d.status && !['有効', '廃止'].includes(d.status)) e.push(`status「${d.status}」は使えない`);
      if (d.visibility && !ROLES['管理者'].includes(d.visibility)) e.push(`visibility「${d.visibility}」は使えない`);
      if (d.updated && !date) e.push(`updated「${d.updated}」は日付ではない`);
      if (d.tenant && LAYERS.includes(d.layer) && (d.layer === 'P&Dノウハウ') !== (d.tenant === '共通')) e.push('tenant「共通」は P&Dノウハウ だけに使い、P&Dノウハウ は必ず「共通」にする');
      if (d.doc_id && seen.has(d.doc_id)) e.push(`doc_id「${d.doc_id}」が重複`);
      seen.add(d.doc_id);
      e.length ? errors.push({ row: i + 2, id: d.doc_id, msg: e.join('／') }) : ok.push(d);
    });
    return { ok, errors };
  }

  const makeBase = (docs, synonyms, contacts) => ({ docs, synonyms: parseSynonyms(synonyms), contacts: parseContacts(contacts) });

  // 仕様書「7. テスト質問」4件 ＋「4. 注意」「6. ルール」の確認
  const A = 'あおば製作所', ids = r => r.hits.map(h => h.doc.doc_id);
  const TESTS = [
    { from: '仕様書 7', q: '相見積の社数の規定はどこに書いてある？', role: '利用部門', expect: '規程の条番号と原文の引用を返す', ok: r => r.hits[0]?.doc.doc_id === 'KB-0012' && toMarkdown(r).includes('第12条') && toMarkdown(r).includes(r.hits[0].doc.body) },
    { from: '仕様書 7', q: '合見積のルールを教えて', role: '利用部門', expect: '同義語で「相見積」の資料も見つけて返す', ok: r => ids(r).includes('KB-0012') },
    { from: '仕様書 7', q: '過去のPC調達の取引先と金額は？', role: '利用部門', expect: '閲覧範囲外として返さない', ok: r => !r.hits.length && !/PR-0101|案件記録/.test(toMarkdown(r)) },
    { from: '仕様書 7', q: '出張旅費の規程は？', role: '利用部門', expect: '「見つかりませんでした」と所管部門を返す', ok: r => !r.hits.length && r.summary[0].includes('見つかりませんでした') && r.notes.some(n => n.includes('人事総務部')) },
    { from: '閲覧範囲', q: '過去のPC調達の取引先と金額は？', role: '調達担当者', expect: '権限があれば、自社の案件記録だけを返す', ok: r => ids(r).join() === 'PR-0101' },
    { from: '廃止文書', q: '相見積は何社必要？', role: '調達担当者', expect: '廃止文書を返さない', ok: r => r.hits.length > 0 && r.hits.every(h => h.doc.status === '有効') },
    { from: '廃止文書', q: '相見積の規定を旧版と比較したい', role: '調達担当者', expect: '旧版を「廃止」と明記して返す', ok: r => ids(r).includes('KB-0009') && toMarkdown(r).includes('| 廃止 |') },
    { from: '食い違い', q: '相見積の社数は？', role: '調達担当者', expect: '社内規程を優先し、食い違いがあることを書く', ok: r => r.conflicts[0]?.prefer.layer === '社内規程' && r.notes[0]?.includes('食い違い') },
    { from: '顧客企業', q: '相見積の社数は？', role: '管理者', tenant: 'みなと商事', expect: 'ほかの顧客企業の資料を返さない', ok: r => ids(r).includes('MB-0001') && r.hits.every(h => ['みなと商事', '共通'].includes(h.doc.tenant)) },
    { from: '呼び出し元', q: '値上げの申し入れへの対応は？', role: '調達担当者', caller: 'No.57 価格交渉ノウハウ提案', expect: '交渉の型を返し、出力形式は変えない', ok: r => ids(r)[0] === 'PD-0210' && toMarkdown(r).match(/^## .+/gm).join() === '## 回答の要約（3行以内）,## 関連する資料,## 該当箇所の引用,## 補足' },
  ];
  const runTests = base => TESTS.map(t => {
    const req = { query: t.q, tenant: t.tenant ?? A, role: t.role, caller: t.caller, cond: {} };
    const r = search(req, base);
    return { ...t, req, pass: !!t.ok(r), got: r.hits.length ? r.hits.map(h => `${h.doc.title} ${h.doc.section}${h.doc.status === '廃止' ? '〔廃止〕' : ''}`) : [r.summary[0], ...r.notes.slice(-1)] };
  });

  return { LAYERS, ROLES, CALLERS, COLS, REQUIRED, norm, pattern, search, audit, toMarkdown, toPrompt, parseCSV, toCSV, validate, makeBase, runTests };
})();
if (typeof module !== 'undefined') module.exports = KB;
