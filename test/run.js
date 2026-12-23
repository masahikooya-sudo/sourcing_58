// node test/run.js
const assert = require('node:assert');
const KB = require('../search.js'), S = require('../data.js'), P = require('../prompt.js');
const base = KB.makeBase(S.docs, S.synonyms, S.contacts);
let bad = 0;
for (const t of KB.runTests(base)) { console.log(t.pass ? 'ok  ' : 'FAIL', t.from, '|', t.q, `(${t.role})`, '→', t.got.join(' / ')); bad += !t.pass; }

const v = KB.validate(S.docs);
assert.deepEqual(v.errors, []);
assert.deepEqual(KB.validate(KB.parseCSV(KB.toCSV(S.docs))).ok, S.docs, 'CSV の往復');
assert.equal(KB.validate([{ ...S.docs[0], visibility: '' }, { ...S.docs[0], tenant: '共通' }]).ok.length, 0, '不正な行は取り込まない');

// どの質問・権限でも、範囲外の資料が回答やプロンプトに出ない
const qs = [...new Set(S.docs.flatMap(d => d.tags.split(',')))];
for (const tenant of ['あおば製作所', 'みなと商事']) for (const role of Object.keys(KB.ROLES)) for (const query of qs) {
  const r = KB.search({ query, tenant, role, cond: {} }, base);
  assert(r.hits.length <= 5);
  const out = KB.toMarkdown(r) + KB.toPrompt(r, P);
  for (const d of S.docs) if (![tenant, '共通'].includes(d.tenant) || !KB.ROLES[role].includes(d.visibility) || d.status === '廃止') assert(!out.includes(d.body), `${d.doc_id} が漏れた: ${query}`);
}
console.log(`漏れの確認：${qs.length * 6} 通り ok`);
for (const query of ['新しい取引先を登録したい', '稟議は誰が承認する？', 'パソコンの標準仕様', '清掃の仕様のポイント', '随契の条件', '急ぎで発注したい', '規程を教えて', '値引き交渉の進め方', '出張でPCを使う', '検収の期限は', 'PCB基板の調達'])
  console.log(query, '→', KB.search({ query, tenant: 'あおば製作所', role: '調達担当者', cond: {} }, base).hits.map(h => h.doc.doc_id + ':' + h.rel.toFixed(2)).join(' ') || 'なし');
process.exit(bad ? 1 : 0);
