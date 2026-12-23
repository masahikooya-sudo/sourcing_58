{
  const $ = id => document.getElementById(id);
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const opts = (vals, all) => (all ? '<option value="">指定なし</option>' : '') + vals.map(v => `<option>${h(v)}</option>`).join('');
  const COND = ['layer', 'doc_type', 'category', 'owner_dept', 'from', 'to'];
  const EXAMPLES = [
    ['相見積の社数の規定はどこに書いてある？', '利用部門'], ['合見積のルールを教えて', '利用部門'],
    ['過去のPC調達の取引先と金額は？', '利用部門'], ['出張旅費の規程は？', '利用部門'],
    ['相見積の規定を旧版と比較したい', '調達担当者'], ['値上げの申し入れへの対応は？', '調達担当者'],
  ];
  let docs = SAMPLE.docs, last = null;
  const base = () => KB.makeBase(docs, $('syn').value, $('con').value);

  // 台帳の内容から選択肢を作り直す（選択中の値は残す）
  function fillOptions() {
    const uniq = k => [...new Set(docs.map(d => d[k]).filter(Boolean))];
    const set = (id, html) => { const v = $(id).value; $(id).innerHTML = html; if ([...$(id).options].some(o => o.value === v)) $(id).value = v; };
    set('tenant', opts(uniq('tenant').filter(t => t !== '共通')));
    set('layer', opts(KB.LAYERS, true));
    for (const k of ['doc_type', 'category', 'owner_dept']) set(k, opts(uniq(k), true));
  }

  // 原文は変えず、当たった語に印だけ付ける
  function highlight(text, concepts) {
    const words = concepts.flatMap(c => c.words).sort((a, b) => b.length - a.length);
    if (!words.length) return h(text);
    let out = '', i = 0;
    for (const m of text.matchAll(new RegExp(words.map(KB.pattern).join('|'), 'gi'))) { out += h(text.slice(i, m.index)) + `<mark>${h(m[0])}</mark>`; i = m.index + m[0].length; }
    return out + h(text.slice(i));
  }

  function run() {
    const query = $('q').value.trim();
    if (!query) { last = null; $('how').innerHTML = ''; $('result').innerHTML = '<p class="none">質問を入れてください</p>'; return; }
    const cond = Object.fromEntries(COND.map(k => [k, $(k).value]));
    const b = base();
    const req = { query, tenant: $('tenant').value, role: $('role').value, caller: $('caller').value, includeOld: $('old').checked, cond };
    const r = last = KB.search(req, b);
    const st = d => d.status === '廃止' ? '<span class="old">廃止</span>' : h(d.status);
    $('result').innerHTML = `
      <section><h2>回答の要約</h2>${r.hits.length ? `<ul class="answer">${r.summary.map(s => `<li>${h(s)}</li>`).join('')}</ul><small>本文から該当する一文を抜き出しています。</small>` : `<p class="none">${h(r.summary[0])}</p>`}</section>
      ${r.hits.length ? `<section><h2>関連する資料</h2><table class="stack"><thead><tr>${['順位', '区分', '文書名', '該当箇所', '内容の要旨', '改定日', '状態'].map(t => `<th>${t}</th>`).join('')}</tr></thead><tbody>${
        r.hits.map((x, i) => `<tr><td data-l="順位">${i + 1}</td><td data-l="区分" class="layer nw">${h(x.doc.layer)}</td><td data-l="文書名">${h(x.doc.title)}</td><td data-l="該当箇所">${h(x.doc.section)}</td><td data-l="内容の要旨">${h(x.gist)}</td><td data-l="改定日" class="nw">${h(x.doc.updated)}</td><td data-l="状態" class="nw">${st(x.doc)}</td></tr>`).join('')}</tbody></table></section>
      <section><h2>該当箇所の引用</h2>${r.hits.map(x => `<blockquote><cite><span class="layer">【${h(x.doc.layer)}】</span>${h(x.doc.title)}・${h(x.doc.section)}${x.doc.status === '廃止' ? ' <span class="old">廃止</span>' : ''}</cite><p>${highlight(x.doc.body, r.concepts)}</p><small>${h(x.doc.doc_id)}　所管：${h(x.doc.owner_dept)}</small></blockquote>`).join('')}</section>` : ''}
      <section><h2>補足</h2>${r.notes.length ? `<ul>${r.notes.map(n => `<li>${h(n)}</li>`).join('')}</ul>` : '<p>特になし</p>'}</section>
      <div class="acts"><button data-copy="md">回答をMarkdownでコピー</button><button data-copy="prompt">AI用プロンプトをコピー</button></div>
      <small>AI用プロンプトには、仕様書のプロンプトと質問、この利用者が閲覧できる資料${r.visible.length}件が入ります。</small>`;

    const max = r.funnel[0][1] || 1, out = KB.audit(req, b, r);
    $('how').innerHTML = `
      <section><h2>検索のしかた</h2><h3>使った言葉</h3>${r.concepts.map(c => `<p class="word"><b>${h(c.label)}</b>${c.found ? '' : ' <span class="old">該当なし</span>'}${c.words.length > 1 ? `<br><small>${h(c.words.slice(1).join('、'))}</small>` : ''}</p>`).join('') || '<p>なし</p>'}
      ${r.wantsCases ? '<p><small>過去の実績を尋ねているため、案件記録に絞りました。</small></p>' : ''}${r.wantsOld ? '<p><small>旧版との比較とみなし、廃止文書も含めました。</small></p>' : ''}</section>
      <section><h3>資料の絞り込み</h3>${r.funnel.map(([t, n]) => `<div class="bar"><span>${t}<b>${n}件</b></span><i style="width:${n / max * 100}%"></i></div>`).join('')}</section>
      <section><details id="audit"><summary>除外された資料（確認用）</summary><p><small>本番の利用者には見せない情報です。質問に関連するものの、検索前に除いた資料を示します。</small></p>${out.length ? `<ul>${out.map(o => `<li>${h(o.doc.title)} ${h(o.doc.section)}<br><small>${h(o.why)}</small></li>`).join('')}</ul>` : '<p>ありません</p>'}</details></section>`;
  }

  function drawLedger() {
    const q = KB.norm($('find').value);
    const list = docs.filter(d => !q || KB.norm(Object.values(d).join(' ')).includes(q));
    $('ledger-note').textContent = `${docs === SAMPLE.docs ? 'サンプルの台帳' : '取り込んだ台帳'}　${docs.length}件${q ? `のうち${list.length}件を表示` : ''}`;
    const cols = [['doc_id', '番号'], ['title', '文書名'], ['section', '該当箇所'], ['layer', '区分'], ['tenant', '顧客企業'], ['visibility', '閲覧範囲'], ['status', '状態'], ['updated', '改定日'], ['owner_dept', '所管部門'], ['tags', 'タグ']];
    $('ledger').innerHTML = `<table><thead><tr>${cols.map(c => `<th>${c[1]}</th>`).join('')}</tr></thead><tbody>${list.map(d => `<tr>${cols.map(([k]) => `<td class="${['doc_id', 'updated', 'layer', 'visibility', 'status'].includes(k) ? 'nw' : ''}${d[k] === '廃止' ? ' old' : ''}">${h(d[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function drawTests() {
    const rs = KB.runTests(KB.makeBase(SAMPLE.docs, $('syn').value, $('con').value));
    $('t-head').textContent = `テスト　${rs.length}件中${rs.filter(r => r.pass).length}件が期待どおり`;
    $('t-table').innerHTML = `<thead><tr>${['判定', '確認すること', '質問', '期待する動き', '結果', ''].map(t => `<th>${t}</th>`).join('')}</tr></thead><tbody>${rs.map((r, i) => `<tr><td data-l="判定" class="nw ${r.pass ? 'pass' : 'old'}">${r.pass ? '合格' : '不合格'}</td><td data-l="確認すること">${r.from}</td><td data-l="質問"><span>${h(r.q)}<br><small>${h(r.req.tenant)}・${h(r.role)}</small></span></td><td data-l="期待する動き">${h(r.expect)}</td><td data-l="結果"><span>${r.got.map(h).join('<br>')}</span></td><td data-l=""><button data-t="${i}">試す</button></td></tr>`).join('')}</tbody>`;
    $('t-table').onclick = e => { const i = e.target.dataset.t; if (i !== undefined) { if (docs !== SAMPLE.docs) setDocs(SAMPLE.docs); ask(rs[i].req); } };
  }

  function clearCond() { COND.forEach(k => $(k).value = ''); $('old').checked = false; }
  function ask({ query, role, tenant, caller }) {
    clearCond();
    $('q').value = query; $('role').value = role;
    if (tenant) $('tenant').value = tenant;
    $('caller').value = caller ?? Object.keys(KB.CALLERS)[0];
    run(); go('search');
  }
  function setDocs(d) { docs = d; fillOptions(); drawLedger(); run(); }

  function go(v) { if (location.hash.slice(1) === v) show(); else location.hash = v; }
  function show() {
    const v = ['docs', 'dict', 'tests'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'search';
    for (const b of $('nav').children) { $('v-' + b.dataset.v).hidden = b.dataset.v !== v; b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); }
    if (v === 'tests') drawTests();
    scrollTo(0, 0);
  }

  function importText(text) {
    const { ok, errors } = KB.validate(KB.parseCSV(text));
    const msg = t => `<p><b>${t}</b></p>`;
    const list = errors.length ? `<ul style="margin-bottom:16px">${errors.slice(0, 20).map(e => `<li>${e.row}行目 ${h(e.id)}：${h(e.msg)}</li>`).join('')}${errors.length > 20 ? `<li>ほか${errors.length - 20}行</li>` : ''}</ul>` : '';
    if (!ok.some(d => d.tenant !== '共通')) { $('imp-msg').innerHTML = msg('取り込めませんでした。顧客企業の資料が1件以上必要です。台帳は変えていません。') + list; return; }
    setDocs(ok);
    $('imp-msg').innerHTML = msg(`${ok.length}件を取り込みました。${errors.length ? `誤りのある${errors.length}行は除きました。` : ''}`) + list;
  }

  async function copy(btn, text) {
    const label = btn.dataset.label ??= btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'コピーしました'; } catch { btn.textContent = 'コピーできませんでした'; }
    setTimeout(() => { btn.textContent = label; }, 1800);
  }

  $('syn').value = SAMPLE.synonyms; $('con').value = SAMPLE.contacts;
  $('role').innerHTML = opts(Object.keys(KB.ROLES)); $('caller').innerHTML = opts(Object.keys(KB.CALLERS));
  $('chips').innerHTML = EXAMPLES.map(([q], i) => `<button type="button" data-i="${i}">${h(q)}</button>`).join('');
  fillOptions();

  $('form').onsubmit = e => { e.preventDefault(); run(); };
  for (const id of ['tenant', 'role', 'caller', 'old', ...COND]) $(id).onchange = run;
  $('clear').onclick = () => { clearCond(); run(); };
  $('chips').onclick = e => { const x = EXAMPLES[e.target.dataset.i]; if (x) ask({ query: x[0], role: x[1] }); };
  $('nav').onclick = e => e.target.dataset.v && go(e.target.dataset.v);
  $('result').onclick = e => { const k = e.target.dataset.copy; if (k) copy(e.target, k === 'md' ? KB.toMarkdown(last) : KB.toPrompt(last, AGENT_PROMPT)); };
  $('syn').oninput = $('con').oninput = run;
  $('find').oninput = drawLedger;
  $('csv').onclick = e => copy(e.target, KB.toCSV(docs));
  $('reset').onclick = () => { setDocs(SAMPLE.docs); $('imp-msg').innerHTML = '<p><b>サンプルに戻しました。</b></p>'; };
  $('load').onclick = () => importText($('paste').value);
  $('file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('shift_jis').decode(buf); }
    importText(text); e.target.value = '';
  };
  addEventListener('hashchange', show);

  // 公開ページが更新されて読み直されても、入力中の内容を残す
  const FIELDS = ['syn', 'con', 'q', 'tenant', 'role', 'caller', ...COND, 'paste', 'find'];
  const hot = window.claude?.hot;
  hot?.snapshot?.(() => ({ docs: docs === SAMPLE.docs ? null : docs, old: $('old').checked, f: FIELDS.map(id => $(id).value) }));
  const start = s => {
    if (s?.f) {
      if (s.docs) { docs = s.docs; fillOptions(); }
      FIELDS.forEach((id, i) => { $(id).value = s.f[i]; }); $('old').checked = s.old;
    } else { $('q').value = EXAMPLES[0][0]; $('role').value = EXAMPLES[0][1]; }
    drawLedger(); run(); show();
  };
  hot?.ready ? hot.ready(start) : start(hot?.data);
}
