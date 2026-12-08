/* ============================================================
 * app.js — 前端交互层：把数据层、生成器、引擎、测试套件串成完整工作台
 * 定位：课程早期的浏览器独立原型；正式版本见 src/main/resources/static/js/app.js
 * ============================================================ */
(function () {
  'use strict';
  const DB = window.DB, G = window.Generator, E = window.Engine, TS = window.TestSuite;

  const S = {
    result: null,          // 当前投档结果
    runRecord: null,       // 当前运行记录
    step: 0,               // 按批执行到第几批
    lastHash: null,        // 上次运行时的数据快照版本
    dataSub: 'school'
  };

  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const batchName = b => ['', '第一批', '第二批', '第三批', '第四批'][b] || ('第' + b + '批');
  const catName = c => ({ self_admission: '自主招生', quota_allocation: '名额分配', unified: '统招' }[c] || c);

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(t._timer); t._timer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function table(cols, rows, opts) {
    if (!rows.length) return '<div class="empty-hint">暂无数据</div>';
    const max = opts && opts.max || 200;
    const head = cols.map(c => '<th>' + esc(c.t) + '</th>').join('');
    const body = rows.slice(0, max).map(r =>
      '<tr>' + cols.map(c => '<td>' + (c.html ? c.html(r) : esc(r[c.k])) + '</td>').join('') + '</tr>'
    ).join('');
    const more = rows.length > max ? '<div class="hint" style="padding:8px">仅显示前 ' + max + ' 条，共 ' + rows.length + ' 条</div>' : '';
    return '<table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>' + more;
  }

  function download(name, text, mime) {
    const blob = new Blob(['\ufeff' + text], { type: (mime || 'text/plain') + ';charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function csv(rows) {
    return rows.map(r => r.map(v => {
      const s = String(v == null ? '' : v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',')).join('\n');
  }

  function refreshCounts() {
    const d = DB.get();
    $('cntSchool').textContent = d.schools.length;
    $('cntStudent').textContent = d.students.length;
    $('cntPlan').textContent = d.plans.length;
    $('cntQual').textContent = d.qualifications.length;
    $('cntPref').textContent = d.preferences.length;
    const ready = d.students.length > 0;
    const pill = $('dataStatus');
    pill.textContent = ready ? ('已载入 ' + d.students.length + ' 名考生') : '未加载数据';
    pill.classList.toggle('ready', ready);
    renderHome();
  }

  function renderHome() {
    const d = DB.get();
    if (!d.students.length) {
      $('homeSnapshot').innerHTML = '<div class="empty-hint">尚未载入数据。点击上方"载入预测试数据集"，或前往"基础数据管理"生成。</div>';
      return;
    }
    const hash = DB.snapshotHash(d);
    const schools = { junior: d.schools.filter(s => s.school_kind === 'junior').length, senior: d.schools.filter(s => s.school_kind === 'senior').length };
    $('homeSnapshot').innerHTML =
      '<div class="stat-cards">' +
      '<div class="stat-card"><div class="k">数据集</div><div class="v" style="font-size:15px">' + esc(d.meta.label || '未命名') + '</div><div class="s">数据版本 ' + hash + '</div></div>' +
      '<div class="stat-card"><div class="k">初中 / 高中</div><div class="v">' + schools.junior + ' / ' + schools.senior + '</div><div class="s">所</div></div>' +
      '<div class="stat-card"><div class="k">考生</div><div class="v">' + d.students.length + '</div><div class="s">人</div></div>' +
      '<div class="stat-card"><div class="k">招生计划</div><div class="v">' + d.plans.length + '</div><div class="s">条 / 合计 ' + d.plans.reduce((s, p) => s + p.initial_quota, 0) + ' 人</div></div>' +
      '<div class="stat-card"><div class="k">志愿</div><div class="v">' + d.preferences.length + '</div><div class="s">条</div></div>' +
      '<div class="stat-card"><div class="k">自招资格</div><div class="v">' + d.qualifications.length + '</div><div class="s">条</div></div>' +
      '</div>' + (d.meta.seed != null ? '<div class="hint" style="margin-top:10px">随机种子：' + esc(d.meta.seed) + '（相同种子可重复生成）</div>' : '');
  }

  function renderData() {
    const d = DB.get();
    const sub = S.dataSub;
    let cols = [], rows = [];
    if (sub === 'school') {
      cols = [
        { t: '编号', k: 'school_id' }, { t: '名称', k: 'school_name' },
        { t: '类别', k: 'school_kind', html: r => r.school_kind === 'junior' ? '初中' : '高中' },
        { t: '高中类型', k: 'senior_type', html: r => r.senior_type === 'demonstration' ? '示范性' : (r.senior_type === 'non_demonstration' ? '非示范' : '—') },
        { t: '统招批次', k: 'zhaosheng_batch', html: r => r.zhaosheng_batch ? batchName(r.zhaosheng_batch) : '—' },
        { t: '自招', k: 'has_self_admission', html: r => r.has_self_admission ? '有' : '—' },
        { t: '名额分配', k: 'has_quota_allocation', html: r => r.has_quota_allocation ? '有' : '—' },
        { t: '总计划', k: 'total_plan' }
      ];
      rows = d.schools;
    } else if (sub === 'student') {
      cols = [
        { t: '考生编号', k: 'student_id' }, { t: '姓名', k: 'student_name' },
        { t: '所属初中', k: 'junior_school_id' }, { t: '总分', k: 'total_score' },
        { t: '同分序号', k: 'tie_break_no' },
        { t: '梯度', k: 'tier', html: r => E.calcTier(r.total_score, +$('paramG1').value || 700, +$('paramDelta').value || 40, +$('paramL').value || 492) }
      ];
      rows = d.students;
    } else if (sub === 'plan') {
      cols = [
        { t: '计划编号', k: 'plan_id' }, { t: '高中', k: 'school_id' },
        { t: '批次', k: 'batch', html: r => '<span class="tag b' + r.batch + '">' + batchName(r.batch) + '</span>' },
        { t: '类别', k: 'category', html: r => catName(r.category) },
        { t: '初始名额', k: 'initial_quota' }, { t: '计划控制线', k: 'control_line', html: r => r.control_line || 'L（全市线）' },
        { t: '名额初中', k: 'quota_junior_id', html: r => r.quota_junior_id || '—' },
        { t: '结转目标', k: 'transfer_to_plan', html: r => r.transfer_to_plan || '—' }
      ];
      rows = d.plans;
    } else if (sub === 'qual') {
      cols = [
        { t: '考生', k: 'student_id' }, { t: '高中', k: 'school_id' },
        { t: '资格状态', k: 'qualified', html: r => r.qualified ? '<span class="tag ok">有效</span>' : '无效' },
        { t: '考核排名', k: 'assessment_rank' }
      ];
      rows = d.qualifications;
    } else {
      cols = [
        { t: '考生', k: 'student_id' }, { t: '批次', k: 'batch', html: r => batchName(r.batch) },
        { t: '志愿序号', k: 'pref_order' }, { t: '目标计划', k: 'target_plan_id' }
      ];
      rows = d.preferences;
    }
    $('dataTable').innerHTML = table(cols, rows, { max: 120 });
  }

  function runValidation() {
    const v = DB.validate(DB.get());
    const html = '<div class="notice ' + (v.ok ? '' : 'small') + '" style="margin-top:12px">' +
      '<strong>' + (v.ok ? '校验通过' : '发现 ' + v.issues.length + ' 个问题') + '</strong>' +
      (v.issues.length ? '<div style="margin-top:8px;max-height:160px;overflow:auto">' +
        v.issues.slice(0, 40).map(i => '<div>' + (i.level === 'error' ? '✗ ' : '! ') + esc(i.message) + '</div>').join('') + '</div>' : '') +
      '</div>';
    $('validationResult').innerHTML = html;
    return v;
  }

  function getParams() {
    return { year: +$('paramYear').value || 2026, L: +$('paramL').value, G1: +$('paramG1').value, delta: +$('paramDelta').value };
  }

  function renderTierPreview() {
    const p = getParams();
    if (!(p.L >= 0 && p.G1 >= p.L && p.delta > 0)) {
      $('tierPreview').innerHTML = '<span style="color:#A32D2D">参数不合法：需满足 L ≤ G₁ 且 Δ > 0</span>';
      return;
    }
    const T = E.maxTier(p.G1, p.delta, p.L);
    let s = '<b>梯度划分：</b>';
    for (let t = 1; t <= T; t++) {
      const lo = t === 1 ? p.G1 : Math.max(p.L, p.G1 - (t - 1) * p.delta);
      const hi = t === 1 ? '∞' : (p.G1 - (t - 2) * p.delta - 1);
      s += '第' + t + '梯度 <b>' + lo + '–' + hi + '</b>　';
      if (t > 8) { s += '…（共' + T + '档）'; break; }
    }
    s += '<br><b>最低控制线 L = ' + p.L + '</b>，低于 L 不参与录取；分数恰好等于梯度线归入较高梯度。';
    $('tierPreview').innerHTML = s;
  }

  function showRunResult(r, mode) {
    S.result = r;
    const v = E.validateParams(getParams(), DB.get());
    if (!v.ok) { $('runStatus').innerHTML = '<div class="notice small">' + v.issues.map(i => esc(i.message)).join('<br>') + '</div>'; return; }

    const vio = r.violations.length;
    $('runStatus').innerHTML =
      '<div class="stat-cards">' +
      '<div class="stat-card"><div class="k">已录取</div><div class="v">' + r.summary.admitted + '</div><div class="s">人</div></div>' +
      '<div class="stat-card"><div class="k">未录取</div><div class="v">' + r.summary.unadmitted + '</div><div class="s">人</div></div>' +
      '<div class="stat-card"><div class="k">有效计划</div><div class="v">' + r.summary.totalEffectivePlan + '</div><div class="s">初始 ' + r.summary.totalInitialPlan + ' + 结转</div></div>' +
      '<div class="stat-card"><div class="k">完成率</div><div class="v">' + r.summary.completionRate + '%</div><div class="s">录取 / 有效计划</div></div>' +
      '<div class="stat-card"><div class="k">违规数</div><div class="v" style="color:' + (vio ? '#A32D2D' : '#0F6E56') + '">' + vio + '</div><div class="s">硬约束检查</div></div>' +
      '<div class="stat-card"><div class="k">执行批次</div><div class="v" style="font-size:17px">' + r.executedBatches.map(batchName).join('→') + '</div><div class="s">数据版本 ' + r.dataVersion + '</div></div>' +
      '</div>' + (vio ? '<div class="notice small" style="margin-top:12px">违规：' + r.violations.map(esc).join('；') + '</div>' : '<div class="notice small" style="margin-top:12px">全部硬约束通过：无重复录取、无超额、录取均对应有效志愿、名额守恒、汇总与明细一致。</div>');

    $('runProgress').innerHTML = '<div class="tier-preview"><b>分批录取：</b>' +
      r.summary.batchStats.map(b => (b.batch <= (r.executedBatches[r.executedBatches.length - 1] || 4) ? batchName(b.batch) : batchName(b.batch) + '(未执行)') + ' ' + b.admitted + ' 人').join('　') +
      '<br><b>逐梯度：</b>' + r.summary.tierStats.filter(t => t.tier > 0).map(t => '第' + t.tier + '梯度 报考' + t.candidates + '/录取' + t.admitted).join('　') + '</div>';

    $('transferTable').innerHTML = r.transfers.length ? table([
      { t: '结转序号', k: 'transfer_seq' }, { t: '来源批次', k: 'batch', html: x => batchName(x.batch) },
      { t: '来源计划', k: 'from_plan_id' }, { t: '目标计划', k: 'to_plan_id' },
      { t: '金额', k: 'amount' }, { t: '说明', k: 'reason' }
    ], r.transfers) : '<div class="empty-hint">本轮无结转记录</div>';

    // 保存运行记录（含规则快照，输入不可静默修改）
    const rec = {
      run_id: r.run_id, created_at: r.generatedAt, params: r.params,
      dataVersion: r.dataVersion, dataLabel: DB.get().meta.label,
      summary: { admitted: r.summary.admitted, unadmitted: r.summary.unadmitted,
        effective: r.summary.totalEffectivePlan, completionRate: r.summary.completionRate, violations: vio },
      mode: mode
    };
    if (!S.runRecord || S.runRecord.run_id !== r.run_id) {
      DB.saveRun(rec); S.runRecord = rec;
    }
    S.lastHash = r.dataVersion;
    renderHistory(); renderStatsSelect();
  }

  function doRun(mode) {
    const d = DB.get();
    if (!d.students.length) { toast('请先载入或生成数据'); return; }
    const v = E.validateParams(getParams(), d);
    if (!v.ok) {
      $('runStatus').innerHTML = '<div class="notice small">' + v.issues.map(i => esc(i.message)).join('<br>') + '</div>';
      switchTab('run'); return;
    }
    if (mode === 'all' || S.step >= 4) S.step = 0;
    if (mode === 'batch') S.step = Math.min(4, S.step + 1);
    const p = getParams(); p.upToBatch = mode === 'all' ? 4 : S.step;
    const r = E.run(p, d);
    showRunResult(r, mode);
    if (mode === 'batch') toast('已执行到' + batchName(S.step));
    else toast('完整投档完成：录取 ' + r.summary.admitted + ' 人');
  }

  function renderQuery() {
    if (!S.result) { $('queryResult').innerHTML = '<div class="empty-hint">请先运行投档，再查询。</div>'; return; }
    const r = S.result, d = DB.get(), mode = $('queryMode').value, key = $('queryKey').value.trim();
    const studentById = new Map(d.students.map(s => [s.student_id, s]));
    const schoolById = new Map(d.schools.map(s => [s.school_id, s]));
    const admitByStudent = new Map(r.admissions.map(a => [a.student_id, a]));
    let html = '';

    if (mode === 'student') {
      const list = d.students.filter(s => !key || s.student_id.includes(key) || s.student_name.includes(key));
      const rows = list.map(s => {
        const a = admitByStudent.get(s.student_id);
        const u = r.unadmitted.find(x => x.student_id === s.student_id);
        const traces = u ? u.prefTrace : (admitByStudent.get(s.student_id) ? [] : []);
        return {
          student_id: s.student_id, student_name: s.student_name, score: s.total_score,
          junior: s.junior_school_id,
          dest: a ? batchName(a.batch) + ' · ' + a.plan_id : '<span class="tag fail">未录取</span>',
          reason: a ? ('志愿' + a.pref_order + ' 录取') : (u ? esc(u.reason) : '—'),
          trace: traces.length ? traces.map(t => batchName(t.batch) + '第' + t.order + '志愿:' + t.reason).join('；') : '—'
        };
      });
      html = table([
        { t: '考生', k: 'student_id' }, { t: '姓名', k: 'student_name' }, { t: '总分', k: 'score' },
        { t: '初中', k: 'junior' }, { t: '去向', k: 'dest', html: x => x.dest },
        { t: '说明', k: 'reason', html: x => x.reason }, { t: '志愿处理轨迹', k: 'trace', html: x => esc(x.trace) }
      ], rows, { max: 200 });
    } else if (mode === 'school' || mode === 'junior') {
      const field = mode === 'school' ? 'school_id' : 'junior_school_id';
      const groups = new Map();
      d.students.forEach(s => {
        const k = s[field];
        if (key && !k.includes(key)) return;
        if (!groups.has(k)) groups.set(k, { students: [], admitted: 0 });
        groups.get(k).students.push(s);
        if (admitByStudent.has(s.student_id)) groups.get(k).admitted++;
      });
      const rows = Array.from(groups, ([id, g]) => ({ id, name: (schoolById.get(id) || {}).school_name || id,
        total: g.students.length, admitted: g.admitted, rate: (g.admitted / g.students.length * 100).toFixed(1) + '%' }));
      html = table([
        { t: mode === 'school' ? '高中编号' : '初中编号', k: 'id' }, { t: '名称', k: 'name' },
        { t: '考生数', k: 'total' }, { t: '录取数', k: 'admitted' }, { t: '录取率', k: 'rate' }
      ], rows);
    } else {
      const rows = r.balances.filter(b => !key || b.plan_id.includes(key) || b.school_id.includes(key)).map(b => ({
        plan: b.plan_id, school: b.school_id, batch: batchName(b.batch), cat: catName(b.category),
        initial: b.initial, in: b.transfer_in, out: b.transfer_out, effective: b.effective,
        admitted: b.admitted, remaining: b.remaining,
        min: b.min_score == null ? '无' : b.min_score,
        last: b.last_admitted ? (b.last_admitted.student_id + '/' + b.last_admitted.score + '/第' + b.last_admitted.pref_order + '志愿') : '无'
      }));
      html = table([
        { t: '计划', k: 'plan' }, { t: '高中', k: 'school' }, { t: '批次', k: 'batch' }, { t: '类别', k: 'cat' },
        { t: '初始', k: 'initial' }, { t: '转入', k: 'in' }, { t: '转出', k: 'out' }, { t: '有效', k: 'effective' },
        { t: '录取', k: 'admitted' }, { t: '余额', k: 'remaining' }, { t: '最低分', k: 'min' }, { t: '末位考生', k: 'last' }
      ], rows);
    }
    $('queryResult').innerHTML = html;
  }

  function renderStatsSelect() {
    const runs = DB.getRuns();
    const sel = $('statsRunSelect');
    sel.innerHTML = runs.length
      ? runs.map(r => '<option value="' + r.run_id + '">' + new Date(r.created_at).toLocaleString('zh-CN') + ' · ' + r.dataLabel + ' · 录取' + r.summary.admitted + '</option>').join('')
      : '<option value="">暂无运行记录</option>';
    if (DB.getRuns().length && S.runRecord) sel.value = S.runRecord.run_id;
  }

  function currentStatsRun() {
    const id = $('statsRunSelect').value;
    if (id && S.result && S.result.run_id === id) return S.result;
    return null;
  }

  function renderStats() {
    const r = currentStatsRun();
    if (!r) {
      $('statsCards').innerHTML = '<div class="empty-hint">请先运行投档，或在上方选择一次历史运行。历史运行的明细快照需在本次会话中重新运行才能展示。</div>';
      $('scoreDistribution').innerHTML = '';
      $('planStats').innerHTML = '<div class="empty-hint">请先运行投档</div>';
      return;
    }
    $('statsCards').innerHTML =
      '<div class="stat-card"><div class="k">招生计划数（初始）</div><div class="v">' + r.summary.totalInitialPlan + '</div></div>' +
      '<div class="stat-card"><div class="k">有效计划数</div><div class="v">' + r.summary.totalEffectivePlan + '</div></div>' +
      '<div class="stat-card"><div class="k">录取人数</div><div class="v">' + r.summary.admitted + '</div></div>' +
      '<div class="stat-card"><div class="k">完成率</div><div class="v">' + r.summary.completionRate + '%</div></div>' +
      '<div class="stat-card"><div class="k">未录取人数</div><div class="v">' + r.summary.unadmitted + '</div></div>' +
      '<div class="stat-card"><div class="k">最低录取分</div><div class="v">' + (r.summary.minAdmittedScore || '—') + '</div></div>';
    const bands = r.summary.scoreBands.filter(b => b.candidates > 0);
    const max = Math.max.apply(null, bands.map(b => b.candidates).concat([1]));
    $('scoreDistribution').innerHTML = bands.map(b =>
      '<div class="bar-row"><div class="bar-label">' + b.label + '</div>' +
      '<div class="bar-track"><div class="bar-fill" style="width:' + (b.candidates / max * 100) + '%"></div></div>' +
      '<div class="bar-val">' + b.candidates + '人/' + b.admitted + '录</div></div>').join('');
    $('planStats').innerHTML = table([
      { t: '计划', k: 'plan_id' }, { t: '批次', k: 'batch', html: x => batchName(x.batch) },
      { t: '类别', k: 'category', html: x => catName(x.category) },
      { t: '有效名额', k: 'effective' }, { t: '录取', k: 'admitted' }, { t: '余额', k: 'remaining' },
      { t: '完成率', k: 'rate', html: x => (x.effective ? (x.admitted / x.effective * 100).toFixed(1) : '0.0') + '%' },
      { t: '最低录取分', k: 'min', html: x => x.min_score == null ? '<span class="hint">无</span>' : x.min_score },
      { t: '末位考生', k: 'last', html: x => x.last_admitted ? (x.last_admitted.student_id + ' / ' + x.last_admitted.score + '分 / 第' + x.last_admitted.pref_order + '志愿 / 同分序' + x.last_admitted.tie_break_no) : '<span class="hint">无</span>' }
    ], r.balances, { max: 100 });
  }

  function renderHistory() {
    const runs = DB.getRuns();
    $('historyTable').innerHTML = runs.length ? table([
      { t: '运行编号', k: 'run_id' }, { t: '时间', k: 'created_at', html: r => new Date(r.created_at).toLocaleString('zh-CN') },
      { t: '数据集', k: 'dataLabel' }, { t: '数据版本', k: 'dataVersion' },
      { t: 'L/G1/Δ', k: 'params', html: r => r.params.L + '/' + r.params.G1 + '/' + r.params.delta },
      { t: '录取', k: 'summary', html: r => r.summary.admitted + '/' + r.summary.effective },
      { t: '完成率', k: 'rate', html: r => r.summary.completionRate + '%' },
      { t: '违规', k: 'vio', html: r => '<span class="tag ' + (r.summary.violations ? 'fail' : 'ok') + '">' + r.summary.violations + '</span>' }
    ], runs, { max: 30 }) : '<div class="empty-hint">暂无运行记录</div>';
  }

  // ---------- 滑档案例 ----------
  function caseOneData(swap) {
    const ds = { meta: { year: 2026, version: 1, label: '案例一：某批次未录取' },
      schools: [], students: [], plans: [], qualifications: [], preferences: [] };
    const sch = (id, name, kind, opt) => ds.schools.push(Object.assign({ school_id: id, school_name: name, school_kind: kind,
      senior_type: null, zhaosheng_batch: null, has_self_admission: 0, has_quota_allocation: 0, total_plan: 0 }, opt || {}));
    sch('J1', '初中一', 'junior');
    sch('A', 'A高中', 'senior', { senior_type: 'demonstration', zhaosheng_batch: 3 });
    sch('B', 'B高中', 'senior', { senior_type: 'demonstration', zhaosheng_batch: 3 });
    const pl = (id, s, b, cat, q) => ds.plans.push({ plan_id: id, year: 2026, school_id: s, batch: b,
      category: cat, initial_quota: q, control_line: 0, quota_junior_id: null, transfer_to_plan: null });
    pl('PA', 'A', 3, 'unified', 1); pl('PB', 'B', 3, 'unified', 1);
    const st = (id, score, tie) => ds.students.push({ student_id: id, student_name: id, junior_school_id: 'J1', total_score: score, tie_break_no: tie });
    st('X', 715, 1); st('H', 710, 2); st('L', 690, 1);
    const pf = (sid, order, pid) => ds.preferences.push({ pref_id: 'PF-' + sid + '-' + order, year: 2026,
      student_id: sid, batch: 3, pref_order: order, target_plan_id: pid });
    pf('X', 1, 'PB');
    if (swap) { pf('H', 1, 'PA'); pf('H', 2, 'PB'); }
    else { pf('H', 1, 'PB'); pf('H', 2, 'PA'); }
    pf('L', 1, 'PA');
    return ds;
  }
  function caseTwoData(swap) {
    const ds = { meta: { year: 2026, version: 1, label: '案例二：全批次未录取' },
      schools: [], students: [], plans: [], qualifications: [], preferences: [] };
    const sch = (id, name, kind, opt) => ds.schools.push(Object.assign({ school_id: id, school_name: name, school_kind: kind,
      senior_type: null, zhaosheng_batch: null, has_self_admission: 0, has_quota_allocation: 0, total_plan: 0 }, opt || {}));
    sch('J1', '初中一', 'junior');
    sch('S', '自招高中', 'senior', { senior_type: 'demonstration', zhaosheng_batch: 3, has_self_admission: 1 });
    sch('U', '热门高中', 'senior', { senior_type: 'demonstration', zhaosheng_batch: 3 });
    sch('V', '第四批高中', 'senior', { senior_type: 'non_demonstration', zhaosheng_batch: 4 });
    const pl = (id, s, b, cat, q) => ds.plans.push({ plan_id: id, year: 2026, school_id: s, batch: b,
      category: cat, initial_quota: q, control_line: 0, quota_junior_id: null, transfer_to_plan: null });
    pl('PS', 'S', 1, 'self_admission', 1); pl('PU', 'U', 3, 'unified', 1); pl('PV', 'V', 4, 'unified', 1);
    const st = (id, score, tie) => ds.students.push({ student_id: id, student_name: id, junior_school_id: 'J1', total_score: score, tie_break_no: tie });
    st('H', 730, 1); st('A', 728, 2); st('B', 725, 3); st('C', 722, 4);
    // A 有自招资格并占满自招计划；H 无自招资格
    ds.qualifications.push({ qual_id: 'QA', year: 2026, student_id: 'A', school_id: 'S', qualified: 1, assessment_rank: 1 });
    const pf = (sid, batch, order, pid) => ds.preferences.push({ pref_id: 'PF-' + sid + '-' + batch + '-' + order, year: 2026,
      student_id: sid, batch: batch, pref_order: order, target_plan_id: pid });
    pf('A', 1, 1, 'PS');                       // A 第一批自招录取后退出
    pf('B', 3, 1, 'PU');                       // B 以第1志愿占满第三批热门校
    pf('C', 4, 1, 'PV');                       // C 以第1志愿占满第四批计划
    pf('H', 1, 1, 'PS');                       // H 无资格，第一批出局
    pf('H', 3, swap ? 1 : 6, 'PU');            // 不合理：把唯一有机会的热门校放第6志愿
    pf('H', 4, swap ? 1 : 6, 'PV');            // 第四批同样放最后
    return ds;
  }

  function runCase(which) {
    const before = which === 1 ? caseOneData(false) : caseTwoData(false);
    const after = which === 1 ? caseOneData(true) : caseTwoData(true);
    const P = which === 1 ? { year: 2026, L: 600, G1: 720, delta: 40 } : { year: 2026, L: 600, G1: 720, delta: 40 };
    const rb = E.run(P, before), ra = E.run(P, after);
    const target = which === 1 ? 'H' : 'H';
    const bAdmit = rb.admissions.find(a => a.student_id === target);
    const aAdmit = ra.admissions.find(a => a.student_id === target);
    const bUn = rb.unadmitted.find(u => u.student_id === target);
    const aUn = ra.unadmitted.find(u => u.student_id === target);
    const fmt = (admit, un) => admit ? (batchName(admit.batch) + ' · ' + admit.plan_id + ' · 第' + admit.pref_order + '志愿') : ('未录取（' + (un ? esc(un.reason) : '—') + '）');
    const html =
      '<div class="notice small">成绩、招生计划、其他考生志愿均保持不变，仅调整高分考生 H 的目标学校志愿序号后重新完整投档。</div>' +
      '<div class="compare">' +
      '<div class="compare-col"><h4>调整前（志愿填报不合理）</h4><div class="big" style="color:' + (bAdmit ? '#0F6E56' : '#A32D2D') + '">' + fmt(bAdmit, bUn) + '</div>' +
      '<div class="kv"><span class="k">H 总分</span><span>710 / 730</span></div>' +
      '<div class="kv"><span class="k">同批次其他考生</span><span>' + rb.admissions.filter(a => a.student_id !== target).map(a => a.student_id + '→' + a.plan_id).join('，') + '</span></div></div>' +
      '<div class="compare-col"><h4>调整后（仅改 H 的志愿顺序）</h4><div class="big" style="color:' + (aAdmit ? '#0F6E56' : '#A32D2D') + '">' + fmt(aAdmit, aUn) + '</div>' +
      '<div class="kv"><span class="k">H 总分</span><span>710 / 730</span></div>' +
      '<div class="kv"><span class="k">同批次其他考生</span><span>' + ra.admissions.filter(a => a.student_id !== target).map(a => a.student_id + '→' + a.plan_id).join('，') + '</span></div></div>' +
      '</div>' +
      '<div class="notice small" style="margin-top:12px"><strong>结论：</strong>' + (aAdmit && !bAdmit ? '志愿调整避免了滑档，验证"同梯度内志愿优先"规则是滑档成因。' : '请结合志愿服务轨迹进一步分析。') +
      ' 两次运行违规数：' + rb.violations.length + ' / ' + ra.violations.length + '</div>';
    $(which === 1 ? 'caseOneResult' : 'caseTwoResult').innerHTML = html;
  }

  function renderTests() {
    const rs = TS.runAll();
    const passed = rs.filter(r => r.pass).length;
    $('testSummary').innerHTML = '<div class="notice" style="margin:0"><strong>测试结果：' + passed + ' / ' + rs.length + ' 通过</strong>　' +
      '预期均为人工推演，非系统输出反推。' + (passed === rs.length ? '全部通过，可进入完整开发。' : '存在失败项，应先修复投档模块。') + '</div>';
    $('testResults').innerHTML = table([
      { t: '编号', k: 'id' }, { t: '场景', k: 'title' },
      { t: '结果', k: 'pass', html: r => '<span class="tag ' + (r.pass ? 'ok' : 'fail') + '">' + (r.pass ? '通过' : '失败') + '</span>' },
      { t: '人工预期', k: 'expected', html: r => esc(r.expected) },
      { t: '系统实际', k: 'actual', html: r => esc(r.actual) }
    ], rs);
    return rs;
  }

  function showFixture() {
    const ds = TS.G_DATA();
    const schoolRows = ds.schools.map(s => ({ id: s.school_id, name: s.school_name, kind: s.school_kind === 'junior' ? '初中' : '高中',
      type: s.senior_type === 'demonstration' ? '示范' : (s.senior_type === 'non_demonstration' ? '非示范' : '—'), batch: s.zhaosheng_batch || '—' }));
    const planRows = ds.plans.map(p => ({ id: p.plan_id, school: p.school_id, batch: p.batch, cat: catName(p.category),
      quota: p.initial_quota, junior: p.quota_junior_id || '—', to: p.transfer_to_plan || '—' }));
    const stuRows = ds.students.map(s => ({ id: s.student_id, junior: s.junior_school_id, score: s.total_score, tie: s.tie_break_no }));
    $('fixtureView').innerHTML =
      '<h4 style="margin:6px 0">规则参数（人工设定）</h4><div class="tier-preview">L=600，G₁=700，Δ=40；梯度1≥700，梯度2=660–699，梯度3=620–659，梯度4=600–619，低于600不参与。<br>自招计划线默认 L；名额分配按高中×初中隔离；第一、二批余额只结转一次到本校第三批统招。</div>' +
      '<h4 style="margin:14px 0 6px">学校（2 初中 + 4 高中）</h4>' + table([{ t: '编号', k: 'id' }, { t: '名称', k: 'name' }, { t: '类别', k: 'kind' }, { t: '类型', k: 'type' }, { t: '统招批次', k: 'batch' }], schoolRows) +
      '<h4 style="margin:14px 0 6px">招生计划（8 条）</h4>' + table([{ t: '计划', k: 'id' }, { t: '高中', k: 'school' }, { t: '批次', k: 'batch' }, { t: '类别', k: 'cat' }, { t: '名额', k: 'quota' }, { t: '名额初中', k: 'junior' }, { t: '结转目标', k: 'to' }], planRows) +
      '<h4 style="margin:14px 0 6px">考生（16 人，成绩由人工设定）</h4>' + table([{ t: '考生', k: 'id' }, { t: '初中', k: 'junior' }, { t: '总分', k: 'score' }, { t: '同分序号', k: 'tie' }], stuRows) +
      '<div class="notice small" style="margin-top:12px">志愿表：前 4 名有 H1 自招资格并填第一批；每人填第二批所属初中的名额分配、第三批 H1/H2 统招各 2 志愿、第四批 H3/H4 统招各 2 志愿。逐轮人工推演见各测试场景的"人工预期"列。</div>';
  }

  function initAbout() {
    $('aboutContent').innerHTML =
      '<h3>系统定位</h3><p>本作业是教学模拟，不要求完整复现现实政策。统一按照任务书的简化规则实现；官方资料仅用于理解业务背景。全部代码零依赖，双击 <code>index.html</code> 即可运行。</p>' +
      '<h3>已实现的简化范围</h3><ul>' +
      '<li>全部考生视为具有公办高中报考资格，不区分户籍、区域、应往届、学籍年限。</li>' +
      '<li>不考虑政策加分、同等条件优先、参考科目等级；中考总分直接作为投档分。</li>' +
      '<li>只模拟公办普通高中；只有第三批招生高中设第一、二批计划；第四批高中只在第四批招生。</li>' +
      '<li>第一批只保留自主招生（1 志愿）；第二批名额分配（3 志愿）；第三/四批统招（各 6 志愿）。</li>' +
      '<li>不模拟退档、放弃录取、报到注册、补录、考试报名与电脑派位。</li></ul>' +
      '<h3>核心算法</h3><p>按批次 1→2→3→4 执行；每批先高梯度后低梯度；同一梯度内先第一志愿后第二志愿；每一志愿轮次对报考同一计划且未录取的合格考生，按总分降序、同分序号升序录取至满额。<b>不得按考生逐个扫描全部志愿。</b>考生一旦录取立即退出后续批次。</p>' +
      '<h3>计划切分与结转</h3><p>总计划 → 自招 10% → 名额分配 50% → 剩余统招。第一、二批未完成名额只结转一次到本校指定第三批统招计划，第二批先汇总各初中剩余名额；第三、四批余缺不互转。</p>' +
      '<h3>统计口径</h3><p>最低录取分 = 该计划已录取考生总分最小值；末位考生 = 按实际录取顺序最后录取的人，另报总分、志愿序号、同分序号。二者分别计算；无人录取显示"无"，不用 0 分代替。</p>' +
      '<h3>已知限制</h3><ul>' +
      '<li>浏览器端使用 localStorage 持久化，大规模数据（如 15 万考生）建议通过 JSON 导入导出并自行评估性能。</li>' +
      '<li>按前 10% 考生生成 G₁ 为选做功能，本系统采用人工设定 G₁；梯度线按 Δ 递减。</li>' +
      '<li>历史运行保存规则与数据版本标识，明细快照需在同一会话内查看；跨会话请依据导出的规则参数重新运行复现。</li></ul>';
  }

  const RULES =
    '<h4>批次与志愿上限</h4><p>第一批自主招生 1 志愿；第二批名额分配 3 志愿（按高中×初中隔离）；第三批示范高中统招 6 志愿；第四批非示范高中统招 6 志愿。</p>' +
    '<h4>投档优先级</h4><p>批次 → 梯度（高→低）→ 志愿序号（1→N）→ 总分（降序）→ 同分序号（升序）。录取至计划满额，录取即退出后续批次。</p>' +
    '<h4>梯度划分</h4><p>第1梯度 ≥ G₁；第 k 梯度 = [G₁−(k−1)Δ, G₁−(k−2)Δ)；最后一档截至 L；低于 L 不参与。分数等于梯度线归入较高梯度。</p>' +
    '<h4>控制线</h4><p>L 为全市最低控制线，投档前确定；学校实际录取最低分由投档结果产生，不得预先写入录取条件。自招/名额分配可另设控制线但不得低于 L。</p>' +
    '<h4>结转</h4><p>第一、二批未完成名额并入本校指定第三批统招计划，只转一次；第二批先汇总各初中剩余名额；有效计划 = 初始 + 转入 − 转出。</p>' +
    '<h4>五条硬约束</h4><p>①每人每次最多录取一次 ②不超额 ③录取对应有效志愿 ④名额守恒 ⑤汇总与明细一致。</p>';

  function switchTab(tab) {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + tab));
    if (tab === 'data') renderData();
    if (tab === 'run') renderTierPreview();
    if (tab === 'query') renderQuery();
    if (tab === 'stats') renderStats();
    if (tab === 'history') renderHistory();
    if (tab === 'about' && !$('aboutContent').innerHTML) initAbout();
  }

  function bind() {
    document.querySelectorAll('.nav-item').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    $('btnHelp').onclick = () => { $('ruleDrawer').hidden = false; $('drawerMask').hidden = false; };
    $('btnCloseDrawer').onclick = $('drawerMask').onclick = () => { $('ruleDrawer').hidden = true; $('drawerMask').hidden = true; };
    $('ruleDrawerBody').innerHTML = RULES;

    $('btnLoadSmall').onclick = () => {
      const ds = TS.G_DATA();
      DB.set(ds);
      $('paramL').value = 600; $('paramG1').value = 700; $('paramDelta').value = 40;
      $('paramYear').value = 2026;
      S.result = null; S.step = 0; S.runRecord = null;
      refreshCounts(); renderTierPreview();
      toast('已载入小数据集（2初中/4高中/16考生）');
    };
    $('btnRunTestsHome').onclick = () => { switchTab('test'); renderTests(); };
    $('btnGoGen').onclick = () => switchTab('data');
    $('btnGoRun').onclick = () => switchTab('run');

    $('btnGenerate').onclick = () => {
      const opt = {
        seed: +$('genSeed').value || 1, year: +$('paramYear').value || 2026,
        juniorCount: +$('genJunior').value, seniorCount: +$('genSenior').value,
        studentCount: +$('genStudents').value, planPerSchool: +$('genPlanEach').value,
        selfAdmission: $('genSelfAdmission').checked, quotaAllocation: $('genQuota').checked
      };
      const ds = G.generate(opt);
      DB.set(ds);
      S.result = null; S.step = 0; S.runRecord = null;
      refreshCounts(); renderData();
      toast('已生成 ' + ds.students.length + ' 名考生，种子 ' + opt.seed);
    };

    document.querySelectorAll('#dataSubTabs .sub').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('#dataSubTabs .sub').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); S.dataSub = b.dataset.sub; renderData();
    }));

    $('btnValidateData').onclick = () => { const v = runValidation(); toast(v.ok ? '数据校验通过' : '发现 ' + v.issues.length + ' 个问题'); };
    $('btnExportData').onclick = () => { download('admission-dataset.json', DB.exportJSON(), 'application/json'); toast('数据已导出'); };
    $('btnImportData').onclick = () => $('fileImport').click();
    $('fileImport').onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        try { DB.importJSON(reader.result); S.result = null; S.step = 0; S.runRecord = null; refreshCounts(); renderData(); toast('导入成功'); }
        catch (err) { toast('导入失败：' + err.message); }
      };
      reader.readAsText(f, 'utf-8');
      e.target.value = '';
    };

    ['paramL', 'paramG1', 'paramDelta'].forEach(id => $(id).addEventListener('input', renderTierPreview));
    $('btnPresetLandmark').onclick = () => { $('paramL').value = 492; $('paramG1').value = 712; $('paramDelta').value = 40; renderTierPreview(); toast('已填入广州2026参考值'); };

    $('btnValidateRun').onclick = () => {
      const v = E.validateParams(getParams(), DB.get());
      const dv = DB.validate(DB.get());
      const issues = v.issues.concat(dv.issues);
      $('runStatus').innerHTML = '<div class="notice ' + (issues.some(i => i.level === 'error') ? 'small' : '') + '" style="margin:0">' +
        '<strong>' + (issues.some(i => i.level === 'error') ? '校验未通过' : '校验通过') + '</strong>' +
        (issues.length ? '<div style="margin-top:6px">' + issues.map(i => esc(i.message)).join('<br>') + '</div>' : '<div>数据合法、参数合法，可以投档。</div>') + '</div>';
    };
    $('btnRunBatch').onclick = () => doRun('batch');
    $('btnRunAll').onclick = () => doRun('all');
    $('btnResetRun').onclick = () => { S.step = 0; S.result = null; S.runRecord = null; $('runStatus').innerHTML = '<div class="empty-hint">已重置。可重新按批执行或完整运行。</div>'; $('runProgress').innerHTML = ''; $('transferTable').innerHTML = '<div class="empty-hint">暂无结转记录</div>'; toast('已重置'); };

    $('btnQuery').onclick = renderQuery;
    $('queryMode').onchange = renderQuery;
    $('statsRunSelect').onchange = renderStats;
    $('btnExportStats').onclick = () => {
      const r = currentStatsRun(); if (!r) { toast('请先运行投档'); return; }
      download('admission-stats.csv', csv([['计划','高中','批次','类别','有效名额','录取','余额','完成率','最低录取分','末位考生','末位分数','末位志愿序号','末位同分序号']].concat(
        r.balances.map(b => [b.plan_id, b.school_id, batchName(b.batch), catName(b.category), b.effective, b.admitted, b.remaining,
          b.effective ? (b.admitted / b.effective * 100).toFixed(2) : '0.00', b.min_score == null ? '无' : b.min_score,
          b.last_admitted ? b.last_admitted.student_id : '无', b.last_admitted ? b.last_admitted.score : '无',
          b.last_admitted ? b.last_admitted.pref_order : '无', b.last_admitted ? b.last_admitted.tie_break_no : '无']))), 'text/csv');
    };
    $('btnExportAdmissions').onclick = () => {
      const r = currentStatsRun(); if (!r) { toast('请先运行投档'); return; }
      download('admission-results.csv', csv([['投档顺序','考生','高中','计划','批次','志愿序号','总分','同分序号','录取理由']].concat(
        r.admissions.map(a => [a.placement_order, a.student_id, (DB.get().schools.find(s => s.school_id === DB.get().plans.find(p => p.plan_id === a.plan_id).school_id) || {}).school_name || '',
          a.plan_id, batchName(a.batch), a.pref_order, a.score, a.tie_break_no,
          (r.logs.find(l => l.placement_order === a.placement_order && l.event_type === 'admit') || {}).reason || '']).concat(
        r.unadmitted.map(u => ['', u.student_id, '', '', '', '', u.score, '', u.reason])))), 'text/csv');
    };

    $('btnCaseOne').onclick = () => runCase(1);
    $('btnCaseTwo').onclick = () => runCase(2);
    $('btnRunAllTests').onclick = () => renderTests();
    $('btnShowFixture').onclick = showFixture;

    initAbout(); refreshCounts(); renderTierPreview(); renderHistory(); renderStatsSelect();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
