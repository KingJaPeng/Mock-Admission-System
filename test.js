/* ============================================================
 * test.js — 小数据集预测试与验收（浏览器原型版）
 * 原则：所有 expected 均为人工推演结果，不得用系统输出反推。
 * 覆盖任务书 13 个必测场景 + 5 条系统硬约束。
 * 定位：课程早期的浏览器独立原型；正式版本见 src/test 与 SelfTestService
 * 浏览器：window.TestSuite  |  Node：module.exports
 * ============================================================ */
(function (root, factory) {
  const E = (typeof module !== 'undefined' && module.exports)
    ? require('./engine.js') : root.Engine;
  const DB = (typeof module !== 'undefined' && module.exports)
    ? require('./db.js') : root.DB;
  const api = factory(E, DB);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TestSuite = api;
})(typeof window !== 'undefined' ? window : globalThis, function (Engine, DB) {
  'use strict';

  function data(label) {
    return { meta: { year: 2026, version: 1, label: label || '人工构造小数据集' },
      schools: [], students: [], plans: [], qualifications: [], preferences: [] };
  }
  function sch(ds, id, name, kind, opt) {
    opt = opt || {};
    ds.schools.push({ school_id: id, school_name: name, school_kind: kind,
      senior_type: opt.type || null, zhaosheng_batch: opt.batch || null,
      has_self_admission: opt.self || 0, has_quota_allocation: opt.quota || 0,
      total_plan: opt.total || 0 });
  }
  function stu(ds, id, junior, score, tie, name) {
    ds.students.push({ student_id: id, student_name: name || id,
      junior_school_id: junior, total_score: score, tie_break_no: tie });
  }
  function plan(ds, id, school, batch, cat, quota, opt) {
    opt = opt || {};
    ds.plans.push({ plan_id: id, year: 2026, school_id: school, batch: batch,
      category: cat, initial_quota: quota, control_line: opt.line || 0,
      quota_junior_id: opt.junior || null, transfer_to_plan: opt.to || null });
  }
  function pref(ds, sid, batch, order, pid) {
    ds.preferences.push({ pref_id: 'P-' + sid + '-' + batch + '-' + order,
      year: 2026, student_id: sid, batch: batch, pref_order: order, target_plan_id: pid });
  }
  function qual(ds, sid, school, rank) {
    ds.qualifications.push({ qual_id: 'Q-' + sid + '-' + school, year: 2026,
      student_id: sid, school_id: school, qualified: 1, assessment_rank: rank });
  }
  function params(L, G1, d) { return { year: 2026, L: L, G1: G1, delta: d || 40 }; }

  // 结果整理：谁录取到哪个计划
  function admitMap(r) {
    const m = {};
    r.admissions.forEach(a => { m[a.student_id] = { plan: a.plan_id, batch: a.batch, order: a.pref_order, score: a.score }; });
    return m;
  }
  function planById(r, id) { return r.balances.find(b => b.plan_id === id); }

  // ---------- 人工预期与测试定义 ----------
  const TESTS = [];
  function T(id, title, expectation, fn) { TESTS.push({ id, title, expectation, fn }); }

  // 场景1：梯度优先
  T('S01', '梯度优先：高梯度后志愿优先于低梯度前志愿',
    'G1=700,L=600。C(720,梯度1)录Y；B(710,梯度1)第二志愿录X；A(690,梯度2)第一志愿X因梯度低且X已满而不录',
    function () {
      const ds = data('S01 梯度优先');
      sch(ds, 'J1', '初中一', 'junior'); sch(ds, 'J2', '初中二', 'junior');
      sch(ds, 'X', 'X高中', 'senior', { type: 'demonstration', batch: 3 });
      sch(ds, 'Y', 'Y高中', 'senior', { type: 'demonstration', batch: 3 });
      plan(ds, 'PX', 'X', 3, 'unified', 1);
      plan(ds, 'PY', 'Y', 3, 'unified', 1);
      stu(ds, 'C', 'J1', 720, 1); stu(ds, 'B', 'J2', 710, 1); stu(ds, 'A', 'J1', 690, 1);
      pref(ds, 'C', 3, 1, 'PY');
      pref(ds, 'B', 3, 1, 'PY'); pref(ds, 'B', 3, 2, 'PX');
      pref(ds, 'A', 3, 1, 'PX');
      const r = Engine.run(params(600, 700, 40), ds);
      const m = admitMap(r);
      const pass = m['C'] && m['C'].plan === 'PY' && m['B'] && m['B'].plan === 'PX' &&
                   !m['A'] && r.violations.length === 0;
      return { pass, expected: 'C→Y, B→X, A未录取',
        actual: `C→${m['C'] ? m['C'].plan : '无'}, B→${m['B'] ? m['B'].plan : '无'}, A→${m['A'] ? m['A'].plan : '未录取'}` };
    });

  // 场景2：同梯度志愿优先（任务书最低测试示例）
  T('S02', '同梯度志愿优先：低分第一志愿优于高分第二志愿',
    'G1=720,L=600。乙(710)第一志愿B满→第二志愿A；甲(690)第一志愿A。A先录甲再录乙：最低分690、末位考生乙(710,志愿2)',
    function () {
      const ds = data('S02 同梯度志愿优先');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'A', 'A高中', 'senior', { type: 'demonstration', batch: 3 });
      sch(ds, 'B', 'B高中', 'senior', { type: 'demonstration', batch: 3 });
      plan(ds, 'PA', 'A', 3, 'unified', 2);
      plan(ds, 'PB', 'B', 3, 'unified', 1);
      stu(ds, '甲', 'J1', 690, 1); stu(ds, '乙', 'J1', 710, 1); stu(ds, '丙', 'J1', 715, 1);
      pref(ds, '甲', 3, 1, 'PA');
      pref(ds, '乙', 3, 1, 'PB'); pref(ds, '乙', 3, 2, 'PA');
      pref(ds, '丙', 3, 1, 'PB');
      const r = Engine.run(params(600, 720, 40), ds);
      const pA = planById(r, 'PA');
      const okA = pA.admitted_list.join(',') === '甲,乙';
      const okMin = pA.min_score === 690;
      const okLast = pA.last_admitted.student_id === '乙' && pA.last_admitted.score === 710 && pA.last_admitted.pref_order === 2;
      return { pass: okA && okMin && okLast && r.violations.length === 0,
        expected: 'A录取顺序[甲,乙]；最低分690；末位乙/710/志愿2',
        actual: `A录取[${pA.admitted_list.join(',')}]；最低分${pA.min_score}；末位${pA.last_admitted.student_id}/${pA.last_admitted.score}/志愿${pA.last_admitted.pref_order}` };
    });

  // 场景3：分数与同分顺序
  T('S03', '分数与同分顺序：总分降序、同分序号升序',
    '同梯度同第一志愿，乙(680,同分序1)先于甲(680,同分序2)，丙(670)最后；计划2人→录乙、甲，丙落选',
    function () {
      const ds = data('S03 分数与同分顺序');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'X', 'X高中', 'senior', { type: 'demonstration', batch: 3 });
      plan(ds, 'PX', 'X', 3, 'unified', 2);
      stu(ds, '甲', 'J1', 680, 2); stu(ds, '乙', 'J1', 680, 1); stu(ds, '丙', 'J1', 670, 1);
      pref(ds, '甲', 3, 1, 'PX'); pref(ds, '乙', 3, 1, 'PX'); pref(ds, '丙', 3, 1, 'PX');
      const r = Engine.run(params(600, 700, 40), ds);
      const list = planById(r, 'PX').admitted_list.join(',');
      return { pass: list === '乙,甲' && !admitMap(r)['丙'],
        expected: '录取顺序 乙(680/序1),甲(680/序2)；丙落选', actual: '录取顺序 ' + list + '；丙' + (admitMap(r)['丙'] ? '录取' : '落选') };
    });

  // 场景4：边界分数
  T('S04', '边界分数：等于控制线/梯度线进入对应范围，低1分降级或不具资格',
    'calcTier: 700→1, 699→2, 660→2, 659→3, 600→4, 599→0；计划线680时680可录、679不可录',
    function () {
      const t = [];
      t.push([Engine.calcTier(700, 700, 40, 600), 1]);
      t.push([Engine.calcTier(699, 700, 40, 600), 2]);
      t.push([Engine.calcTier(660, 700, 40, 600), 2]);
      t.push([Engine.calcTier(659, 700, 40, 600), 3]);
      t.push([Engine.calcTier(600, 700, 40, 600), 4]);
      t.push([Engine.calcTier(599, 700, 40, 600), 0]);
      const tierOk = t.every(x => x[0] === x[1]);
      const ds = data('S04 边界分数');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'X', 'X高中', 'senior', { type: 'demonstration', batch: 3 });
      plan(ds, 'PX', 'X', 3, 'unified', 2, { line: 680 });
      stu(ds, 'A', 'J1', 680, 1); stu(ds, 'B', 'J1', 679, 1);
      pref(ds, 'A', 3, 1, 'PX'); pref(ds, 'B', 3, 1, 'PX');
      const r = Engine.run(params(600, 700, 40), ds);
      const m = admitMap(r);
      const pass = tierOk && !!m['A'] && !m['B'] && r.violations.length === 0;
      return { pass,
        expected: '梯度[1,2,2,3,4,0]；680分录取、679分不录',
        actual: `梯度[${t.map(x => x[0]).join(',')}]；A(680)${m['A'] ? '录' : '不录'}、B(679)${m['B'] ? '录' : '不录'}` };
    });

  // 场景5：自主招生
  T('S05', '自主招生：资格 + 控制线 + 考核排名',
    '计划2人线650。乙(680,排名1)与甲(700,排名2)录取；丙(720)无资格不录；丁(630)低于计划线不录',
    function () {
      const ds = data('S05 自主招生');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'H', 'H高中', 'senior', { type: 'demonstration', batch: 3, self: 1 });
      plan(ds, 'PS', 'H', 1, 'self_admission', 2, { line: 650 });
      plan(ds, 'PU', 'H', 3, 'unified', 2);
      stu(ds, '甲', 'J1', 700, 1); stu(ds, '乙', 'J1', 680, 1);
      stu(ds, '丙', 'J1', 720, 1); stu(ds, '丁', 'J1', 630, 1);
      qual(ds, '甲', 'H', 2); qual(ds, '乙', 'H', 1); qual(ds, '丁', 'H', 3);
      pref(ds, '甲', 1, 1, 'PS'); pref(ds, '乙', 1, 1, 'PS');
      pref(ds, '丙', 1, 1, 'PS'); pref(ds, '丁', 1, 1, 'PS');
      const r = Engine.run(params(600, 700, 40), ds);
      const list = planById(r, 'PS').admitted_list.join(',');
      const pass = list === '乙,甲' && !admitMap(r)['丙'] && !admitMap(r)['丁'] && r.violations.length === 0;
      return { pass, expected: '自招录取[乙,甲]；丙无资格、丁低线均未录',
        actual: `自招录取[${list}]；丙${admitMap(r)['丙'] ? '录' : '未录'}、丁${admitMap(r)['丁'] ? '录' : '未录'}` };
    });

  // 场景6：跨批次排除
  T('S06', '跨批次排除：前批录取退出，前批落选可继续',
    '甲自招排名1录取后不再占第三批；乙自招排名2落选后第三批统招录取',
    function () {
      const ds = data('S06 跨批次排除');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'H', 'H高中', 'senior', { type: 'demonstration', batch: 3, self: 1 });
      sch(ds, 'U', 'U高中', 'senior', { type: 'demonstration', batch: 3 });
      plan(ds, 'PS', 'H', 1, 'self_admission', 1);
      plan(ds, 'PU', 'U', 3, 'unified', 1);
      stu(ds, '甲', 'J1', 700, 1); stu(ds, '乙', 'J1', 690, 1);
      qual(ds, '甲', 'H', 1); qual(ds, '乙', 'H', 2);
      pref(ds, '甲', 1, 1, 'PS'); pref(ds, '乙', 1, 1, 'PS');
      pref(ds, '甲', 3, 1, 'PU'); pref(ds, '乙', 3, 1, 'PU');
      const r = Engine.run(params(600, 700, 40), ds);
      const m = admitMap(r);
      const pass = m['甲'] && m['甲'].plan === 'PS' && m['乙'] && m['乙'].plan === 'PU' && r.violations.length === 0;
      return { pass, expected: '甲→PS(自招)；乙→PU(第三批)',
        actual: `甲→${m['甲'] ? m['甲'].plan : '无'}；乙→${m['乙'] ? m['乙'].plan : '无'}` };
    });

  // 场景7：名额分配隔离
  T('S07', '名额分配隔离：只能竞争所属初中的名额',
    'H校二批分J1、J2各1人。丙(J1,700)只填J2子计划→不可跨校竞争落选；甲(J1,670)录J1子计划；乙(J2,660)录J2子计划',
    function () {
      const ds = data('S07 名额分配隔离');
      sch(ds, 'J1', '初中一', 'junior'); sch(ds, 'J2', '初中二', 'junior');
      sch(ds, 'H', 'H高中', 'senior', { type: 'demonstration', batch: 3, quota: 1 });
      plan(ds, 'PQ1', 'H', 2, 'quota_allocation', 1, { junior: 'J1' });
      plan(ds, 'PQ2', 'H', 2, 'quota_allocation', 1, { junior: 'J2' });
      stu(ds, '甲', 'J1', 670, 1); stu(ds, '丙', 'J1', 700, 1); stu(ds, '乙', 'J2', 660, 1);
      pref(ds, '甲', 2, 1, 'PQ1'); pref(ds, '丙', 2, 1, 'PQ2'); pref(ds, '乙', 2, 1, 'PQ2');
      const r = Engine.run(params(600, 700, 40), ds);
      const m = admitMap(r);
      const pass = m['甲'] && m['甲'].plan === 'PQ1' && m['乙'] && m['乙'].plan === 'PQ2' && !m['丙'] && r.violations.length === 0;
      return { pass, expected: '甲→J1子计划；乙→J2子计划；丙跨初中未录',
        actual: `甲→${m['甲'] ? m['甲'].plan : '无'}；乙→${m['乙'] ? m['乙'].plan : '无'}；丙→${m['丙'] ? m['丙'].plan : '未录'}` };
    });

  // 场景8：名额结转
  T('S08', '名额结转：余额并入指定统招计划，只转一次',
    'H校自招3人名额仅1人合格→转2；二批J1子计划2人仅1人报考→转1；三批统招初始2→有效名额=2+2+1=5',
    function () {
      const ds = data('S08 名额结转');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'H', 'H高中', 'senior', { type: 'demonstration', batch: 3, self: 1, quota: 1 });
      plan(ds, 'PS', 'H', 1, 'self_admission', 3, { to: 'PU' });
      plan(ds, 'PQ', 'H', 2, 'quota_allocation', 2, { junior: 'J1', to: 'PU' });
      plan(ds, 'PU', 'H', 3, 'unified', 2);
      stu(ds, '甲', 'J1', 700, 1); qual(ds, '甲', 'H', 1); pref(ds, '甲', 1, 1, 'PS');
      stu(ds, '乙', 'J1', 690, 1); pref(ds, '乙', 2, 1, 'PQ');
      const r = Engine.run(params(600, 700, 40), ds);
      const pu = planById(r, 'PU');
      const ps = planById(r, 'PS');
      const pq = planById(r, 'PQ');
      const pass = pu.effective === 5 && pu.transfer_in === 3 && ps.transfer_out === 2 && pq.transfer_out === 1 &&
                   r.transfers.length === 2 && r.violations.length === 0;
      return { pass, expected: 'PS转出2、PQ转出1、PU转入3且有效名额5、结转流水2笔',
        actual: `PS转出${ps.transfer_out}、PQ转出${pq.transfer_out}、PU转入${pu.transfer_in}有效${pu.effective}、流水${r.transfers.length}笔` };
    });

  // 场景9：不足额与空结果
  T('S09', '不足额与空结果：无人报考/志愿不足不强行录满',
    'X校3人仅甲1人报考→录1剩2；Y校3人无人报考→录0剩3；均不强行录满',
    function () {
      const ds = data('S09 不足额与空结果');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'X', 'X高中', 'senior', { type: 'demonstration', batch: 3 });
      sch(ds, 'Y', 'Y高中', 'senior', { type: 'demonstration', batch: 3 });
      plan(ds, 'PX', 'X', 3, 'unified', 3); plan(ds, 'PY', 'Y', 3, 'unified', 3);
      stu(ds, '甲', 'J1', 690, 1); pref(ds, '甲', 3, 1, 'PX');
      const r = Engine.run(params(600, 700, 40), ds);
      const px = planById(r, 'PX'), py = planById(r, 'PY');
      const pass = px.admitted === 1 && px.remaining === 2 && py.admitted === 0 && py.remaining === 3 && r.violations.length === 0;
      return { pass, expected: 'X录1剩2；Y录0剩3', actual: `X录${px.admitted}剩${px.remaining}；Y录${py.admitted}剩${py.remaining}` };
    });

  // 场景10：统计口径差异
  T('S10', '统计口径差异：末位考生分数可高于最低录取分',
    '同S02：A校最低录取分690(甲)，末位考生乙710/志愿2；二者分列计算不得混算',
    function () {
      const ds = data('S10 统计口径');
      sch(ds, 'J1', '初中一', 'junior');
      sch(ds, 'A', 'A高中', 'senior', { type: 'demonstration', batch: 3 });
      plan(ds, 'PA', 'A', 3, 'unified', 2);
      stu(ds, '甲', 'J1', 690, 1); stu(ds, '乙', 'J1', 710, 1);
      pref(ds, '甲', 3, 1, 'PA'); pref(ds, '乙', 3, 2, 'PA');
      const r = Engine.run(params(600, 720, 40), ds);
      const p = planById(r, 'PA');
      const pass = p.min_score === 690 && p.last_admitted.score === 710 && r.violations.length === 0;
      return { pass, expected: '最低分690、末位710（不同人）',
        actual: `最低分${p.min_score}、末位${p.last_admitted.score}(${p.last_admitted.student_id})` };
    });

  // 场景11：异常输入
  T('S11', '异常输入：重复/非法数据应提示或拒绝',
    '重复考生、非法分数、重复志愿、无效计划、重复同分序号均被 DB.validate 判为 error',
    function () {
      const cases = [];
      function base() {
        const ds = data('S11 异常输入');
        sch(ds, 'J1', '初中一', 'junior');
        sch(ds, 'H', 'H高中', 'senior', { type: 'demonstration', batch: 3 });
        plan(ds, 'PH', 'H', 3, 'unified', 2);
        stu(ds, '甲', 'J1', 680, 1);
        return ds;
      }
      let d = base(); d.students.push({ student_id: '甲', student_name: '重复', junior_school_id: 'J1', total_score: 600, tie_break_no: 2 });
      cases.push(['重复考生', 'DUP_STUDENT', DB.validate(d)]);
      d = base(); d.students[0].total_score = 999;
      cases.push(['非法分数', 'BAD_SCORE', DB.validate(d)]);
      d = base(); pref(d, '甲', 3, 1, 'PH'); pref(d, '甲', 3, 1, 'PH');
      cases.push(['重复志愿', 'DUP_PREF_ORDER', DB.validate(d)]);
      d = base(); pref(d, '甲', 3, 1, 'NOT_EXIST');
      cases.push(['无效计划', 'BAD_PREF_PLAN', DB.validate(d)]);
      d = base(); d.students.push({ student_id: '乙', student_name: '同分同序', junior_school_id: 'J1', total_score: 680, tie_break_no: 1 });
      cases.push(['重复同分序号', 'DUP_TIE', DB.validate(d)]);

      const pass = cases.every(c => !c[2].ok && c[2].issues.some(i => i.code === c[1]));
      return { pass, expected: '5类异常均报 error',
        actual: cases.map(c => c[0] + ':' + (c[2].issues.some(i => i.code === c[1]) ? '拦截' : '未拦截')).join('；') };
    });

  // 场景12：可重复运行
  T('S12', '可重复运行：同一快照结果一致、不叠加旧录取',
    '相同数据连续运行两次，录取明细集合完全一致，且每次录取总数相同（不叠加）',
    function () {
      const ds = G_DATA();
      const p = params(600, 700, 40);
      const r1 = Engine.run(p, ds), r2 = Engine.run(p, ds);
      const sig = r => r.admissions.map(a => a.student_id + '>' + a.plan_id).sort().join('|');
      const pass = sig(r1) === sig(r2) && r1.summary.admitted === r2.summary.admitted && r1.violations.length === 0 && r2.violations.length === 0;
      return { pass, expected: '两次运行结果签名一致、录取数相同',
        actual: `签名${sig(r1) === sig(r2) ? '一致' : '不一致'}；录取数${r1.summary.admitted}/${r2.summary.admitted}` };
    });

  // 场景13：系统硬约束
  T('S13', '系统硬约束：5条同时满足',
    '①每人最多录取一次 ②不超额 ③录取对应有效志愿 ④名额守恒 ⑤汇总与明细一致',
    function () {
      const ds = G_DATA();
      const r = Engine.run(params(600, 700, 40), ds);
      const set = new Set(r.admissions.map(a => a.student_id));
      const c1 = set.size === r.admissions.length;
      const c2 = r.balances.every(b => b.admitted <= b.effective);
      const c3 = r.violations.filter(v => /志愿/.test(v)).length === 0;
      const c4 = r.balances.every(b => b.effective === b.initial + b.transfer_in - b.transfer_out &&
                                        b.effective - b.admitted === b.remaining);
      const c5 = r.summary.admitted + r.summary.unadmitted === ds.students.length &&
                 r.summary.admitted === r.admissions.length;
      return { pass: c1 && c2 && c3 && c4 && c5 && r.violations.length === 0,
        expected: '5条约束全部满足、violations=0',
        actual: `①${c1 ? '✓' : '✗'}②${c2 ? '✓' : '✗'}③${c3 ? '✓' : '✗'}④${c4 ? '✓' : '✗'}⑤${c5 ? '✓' : '✗'}；违规${r.violations.length}` };
    });

  // 供 S12/S13 使用的通用小数据集（2初中/4高中/16考生，覆盖各批次）
  function G_DATA() {
    const ds = data('通用小数据集：2初中4高中16考生');
    sch(ds, 'J1', '初中一', 'junior'); sch(ds, 'J2', '初中二', 'junior');
    sch(ds, 'H1', '示范一中', 'senior', { type: 'demonstration', batch: 3, self: 1, quota: 1 });
    sch(ds, 'H2', '示范二中', 'senior', { type: 'demonstration', batch: 3, quota: 1 });
    sch(ds, 'H3', '第三高中', 'senior', { type: 'non_demonstration', batch: 4 });
    sch(ds, 'H4', '第四高中', 'senior', { type: 'non_demonstration', batch: 4 });
    plan(ds, 'P1S', 'H1', 1, 'self_admission', 2, { to: 'P1U' });
    plan(ds, 'P1Q1', 'H1', 2, 'quota_allocation', 2, { junior: 'J1', to: 'P1U' });
    plan(ds, 'P1Q2', 'H1', 2, 'quota_allocation', 2, { junior: 'J2', to: 'P1U' });
    plan(ds, 'P1U', 'H1', 3, 'unified', 2);
    plan(ds, 'P2Q1', 'H2', 2, 'quota_allocation', 2, { junior: 'J1', to: 'P2U' });
    plan(ds, 'P2U', 'H2', 3, 'unified', 2);
    plan(ds, 'P3U', 'H3', 4, 'unified', 3);
    plan(ds, 'P4U', 'H4', 4, 'unified', 3);
    const scores = [735, 720, 708, 695, 688, 676, 665, 658, 645, 632, 620, 612, 605, 598, 585, 566];
    scores.forEach((sc, i) => {
      const id = 'S' + String(i + 1).padStart(2, '0');
      const jr = i % 2 === 0 ? 'J1' : 'J2';
      stu(ds, id, jr, sc, 1);
      if (i < 4) { qual(ds, id, 'H1', i + 1); pref(ds, id, 1, 1, 'P1S'); }
      pref(ds, id, 2, 1, jr === 'J1' ? 'P1Q1' : 'P2Q1');
      pref(ds, id, 3, 1, 'P1U'); pref(ds, id, 3, 2, 'P2U');
      pref(ds, id, 4, 1, 'P3U'); pref(ds, id, 4, 2, 'P4U');
    });
    return ds;
  }

  function runAll() {
    return TESTS.map(t => {
      let result;
      try { result = t.fn(); }
      catch (e) { result = { pass: false, expected: t.expectation, actual: '运行异常：' + e.message }; }
      return { id: t.id, title: t.title, expectation: t.expectation,
        pass: !!result.pass, expected: result.expected, actual: result.actual };
    });
  }

  return { runAll, G_DATA, TESTS, params };
});
