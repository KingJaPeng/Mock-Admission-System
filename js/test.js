/**
 * 预测试套件：13 个必测场景 + 5 条系统硬约束。
 * 所有预期均为人工推演结果，不由系统输出反推。
 */
(function (global) {
  'use strict';

  var EngineRef = (typeof Engine !== 'undefined') ? Engine : require('./engine.js');
  var DBRef = (typeof DB !== 'undefined') ? DB : require('./db.js');

  var PARAMS = { year: 2026, L: 600, G1: 700, delta: 40 };

  // ---------------- 构造辅助 ----------------
  function empty() {
    return {
      meta: { year: 2026, seed: null, source: 'test', createdAt: new Date().toISOString(), version: '' },
      juniors: [],
      seniors: [],
      students: [],
      plans: [],
      qualifications: [],
      preferences: []
    };
  }

  function junior(ds, id, name) {
    ds.juniors.push({ id: id, name: name || ('初中' + id), kind: 'junior' });
    return ds;
  }

  function senior(ds, id, opts) {
    opts = opts || {};
    ds.seniors.push({
      id: id,
      name: opts.name || ('高中' + id),
      kind: 'senior',
      type: opts.type || (opts.batch === 4 ? 'non_demonstration' : 'demonstration'),
      batch: opts.batch || 3,
      hasSelfAdmission: !!opts.self,
      hasQuotaAllocation: !!opts.quota,
      totalPlan: opts.total || 0
    });
    return ds;
  }

  function student(ds, id, juniorId, score, tieNo) {
    ds.students.push({
      id: id,
      name: '考生' + id,
      juniorId: juniorId,
      score: score,
      tieNo: tieNo === undefined ? 1 : tieNo
    });
    return ds;
  }

  function plan(ds, id, schoolId, batch, category, quota, controlLine, quotaJuniorId) {
    ds.plans.push({
      id: id,
      year: 2026,
      schoolId: schoolId,
      batch: batch,
      category: category,
      initialQuota: quota,
      controlLine: controlLine === undefined ? PARAMS.L : controlLine,
      quotaJuniorId: quotaJuniorId || null
    });
    return ds;
  }

  function pref(ds, studentId, batch, order, planId) {
    ds.preferences.push({
      id: 'PF-' + studentId + '-' + batch + '-' + order,
      year: 2026,
      studentId: studentId,
      batch: batch,
      order: order,
      planId: planId
    });
    return ds;
  }

  function qual(ds, studentId, schoolId, rank, qualified) {
    ds.qualifications.push({
      id: 'Q-' + studentId + '-' + schoolId,
      year: 2026,
      studentId: studentId,
      schoolId: schoolId,
      qualified: qualified !== false,
      rank: rank
    });
    return ds;
  }

  function admissionOf(result, studentId) {
    for (var i = 0; i < result.admissions.length; i++) {
      if (result.admissions[i].studentId === studentId) return result.admissions[i];
    }
    return null;
  }

  function planStatOf(result, planId) {
    for (var i = 0; i < result.planStats.length; i++) {
      if (result.planStats[i].planId === planId) return result.planStats[i];
    }
    return null;
  }

  function outcomeOf(result, studentId) {
    return result.studentOutcome[studentId] || null;
  }

  function check(code, name, fn) {
    try {
      var detail = fn();
      return { code: code, name: name, pass: true, detail: detail || '符合人工预期' };
    } catch (e) {
      return { code: code, name: name, pass: false, detail: e && e.message ? e.message : String(e) };
    }
  }

  function assert(cond, message) {
    if (!cond) throw new Error(message);
  }

  // ================= 小数据集（2 初中 / 4 高中 / 16 考生） =================
  function fixture() {
    var ds = empty();
    junior(ds, 'J001', '广州市第一中学');
    junior(ds, 'J002', '广州市第二中学');

    senior(ds, 'H001', { name: '广州市第一高级中学', batch: 3, self: true, quota: true, total: 4 });
    senior(ds, 'H002', { name: '广州市第二高级中学', batch: 3, quota: true, total: 3 });
    senior(ds, 'H003', { name: '广州市第三高级中学', batch: 3, total: 4 });
    senior(ds, 'H004', { name: '广州市第四高级中学', batch: 4, total: 2 });

    plan(ds, 'P0001', 'H001', 1, 'self_admission', 1);
    plan(ds, 'P0002', 'H001', 2, 'quota_allocation', 1, 600, 'J001');
    plan(ds, 'P0003', 'H001', 2, 'quota_allocation', 1, 600, 'J002');
    plan(ds, 'P0004', 'H001', 3, 'unified', 1);
    plan(ds, 'P0005', 'H002', 2, 'quota_allocation', 1, 600, 'J001');
    plan(ds, 'P0006', 'H002', 2, 'quota_allocation', 1, 600, 'J002');
    plan(ds, 'P0007', 'H002', 3, 'unified', 1);
    plan(ds, 'P0008', 'H003', 3, 'unified', 4);
    plan(ds, 'P0009', 'H004', 4, 'unified', 2);

    var rows = [
      ['S001', 'J001', 752], ['S002', 'J001', 731], ['S003', 'J002', 718], ['S004', 'J001', 702],
      ['S005', 'J002', 699], ['S006', 'J001', 685], ['S007', 'J002', 672], ['S008', 'J002', 661],
      ['S009', 'J001', 658], ['S010', 'J002', 640], ['S011', 'J001', 627], ['S012', 'J002', 621],
      ['S013', 'J001', 619], ['S014', 'J002', 602], ['S015', 'J001', 599], ['S016', 'J002', 540]
    ];
    rows.forEach(function (r) { student(ds, r[0], r[1], r[2], 1); });

    qual(ds, 'S001', 'H001', 1);
    qual(ds, 'S002', 'H001', 2);
    qual(ds, 'S003', 'H001', 3);

    pref(ds, 'S001', 1, 1, 'P0001');
    pref(ds, 'S002', 1, 1, 'P0001');
    pref(ds, 'S003', 1, 1, 'P0001');

    pref(ds, 'S002', 2, 1, 'P0002');
    pref(ds, 'S003', 2, 1, 'P0003');
    pref(ds, 'S004', 2, 1, 'P0002');
    pref(ds, 'S005', 2, 1, 'P0003');
    pref(ds, 'S006', 2, 1, 'P0002');
    pref(ds, 'S007', 2, 1, 'P0003');
    pref(ds, 'S007', 2, 2, 'P0006');
    pref(ds, 'S008', 2, 1, 'P0006');
    pref(ds, 'S009', 2, 1, 'P0002');
    pref(ds, 'S009', 2, 2, 'P0005');
    pref(ds, 'S010', 2, 1, 'P0006');
    pref(ds, 'S010', 2, 2, 'P0003');
    pref(ds, 'S011', 2, 1, 'P0002');
    pref(ds, 'S011', 2, 2, 'P0005');
    pref(ds, 'S012', 2, 1, 'P0003');
    pref(ds, 'S012', 2, 2, 'P0006');
    pref(ds, 'S013', 2, 1, 'P0005');
    pref(ds, 'S014', 2, 1, 'P0006');

    pref(ds, 'S001', 3, 1, 'P0004');
    pref(ds, 'S001', 3, 2, 'P0008');
    pref(ds, 'S004', 3, 1, 'P0008');
    pref(ds, 'S004', 3, 2, 'P0004');
    pref(ds, 'S004', 3, 3, 'P0007');
    pref(ds, 'S005', 3, 1, 'P0007');
    pref(ds, 'S005', 3, 2, 'P0008');
    pref(ds, 'S006', 3, 1, 'P0008');
    pref(ds, 'S006', 3, 2, 'P0004');
    pref(ds, 'S007', 3, 1, 'P0007');
    pref(ds, 'S008', 3, 1, 'P0008');
    pref(ds, 'S008', 3, 2, 'P0007');
    pref(ds, 'S010', 3, 1, 'P0007');
    pref(ds, 'S011', 3, 1, 'P0008');
    pref(ds, 'S012', 3, 1, 'P0007');
    pref(ds, 'S012', 3, 2, 'P0008');
    pref(ds, 'S013', 3, 1, 'P0008');
    pref(ds, 'S014', 3, 1, 'P0008');
    pref(ds, 'S015', 3, 1, 'P0008');

    pref(ds, 'S013', 4, 1, 'P0009');
    pref(ds, 'S014', 4, 1, 'P0009');
    pref(ds, 'S015', 4, 1, 'P0009');
    pref(ds, 'S016', 4, 1, 'P0009');

    return ds;
  }

  function fixtureExpectations() {
    return [
      { item: '第一批（自主招生）', expected: 'S001 以考核排名 1 被 H001 录取；S002、S003 因名额已满不录取' },
      { item: '第二批（名额分配）', expected: 'S002→H001(J001 名额)、S003→H001(J002 名额)、S009→H002(J001 名额)、S008→H002(J002 名额)' },
      { item: '同梯度志愿优先', expected: 'S007 总分 672，高于 S008 的 661，但 S008 以第一志愿报 H002 名额优先录取，S007 第二志愿落选' },
      { item: '第三批（统招）', expected: 'S004、S006、S011、S012→H003；S005→H002；S007 因 H002 统招计划已满落选' },
      { item: '第四批（统招）', expected: 'S013、S014→H004；S015 599 分、S016 540 分低于 L=600 不参与录取' },
      { item: '未录取名单', expected: 'S007(672)、S010(640)、S015(599)、S016(540)，共 4 人' },
      { item: '录取总数', expected: '12 / 16 人被录取' },
      { item: '最低分与末位', expected: 'H002 统招 P0007 录取最低分 699、末位考生 S005（699 分，第 1 志愿），二者相同属正常情形' },
      { item: '硬约束', expected: '5 条硬约束全部通过，违规数 0' }
    ];
  }

  // ================= 13 个必测场景 =================
  function s01() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, total: 3 });
    plan(ds, 'PA', 'H1', 3, 'unified', 1);
    plan(ds, 'PB', 'H1', 3, 'unified', 1);
    plan(ds, 'PC', 'H1', 3, 'unified', 1);
    student(ds, 'Z', 'J1', 730);
    student(ds, 'X', 'J1', 710);
    student(ds, 'Y', 'J1', 690);
    pref(ds, 'Z', 3, 1, 'PC');
    pref(ds, 'X', 3, 1, 'PC');
    pref(ds, 'X', 3, 2, 'PA');
    pref(ds, 'Y', 3, 1, 'PA');

    var r = EngineRef.run(ds, PARAMS, {});
    var a = admissionOf(r, 'X');
    assert(a && a.planId === 'PA', 'X 应被 PA 录取');
    assert(a.prefOrder === 2, 'X 应通过第 2 志愿录取');
    assert(!admissionOf(r, 'Y'), 'Y 不应被录取（低梯度第 1 志愿不能优先于高梯度第 2 志愿）');
    return 'X（710，第2志愿）先于 Y（690，第1志愿）录取到 PA，梯度优先生效';
  }

  function s02() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, total: 3 });
    plan(ds, 'PA', 'H1', 3, 'unified', 2);
    plan(ds, 'PB', 'H1', 3, 'unified', 1);
    student(ds, 'A1', 'J1', 730);
    student(ds, 'B1', 'J1', 710);
    student(ds, 'C1', 'J1', 690);
    pref(ds, 'A1', 3, 1, 'PB');
    pref(ds, 'B1', 3, 1, 'PB');
    pref(ds, 'B1', 3, 2, 'PA');
    pref(ds, 'C1', 3, 1, 'PA');

    var p = { year: 2026, L: 600, G1: 720, delta: 40 };
    var r = EngineRef.run(ds, p, {});
    var c = admissionOf(r, 'C1');
    var b = admissionOf(r, 'B1');
    var pa = planStatOf(r, 'PA');
    assert(c && c.planId === 'PA', '690 分考生应先被 PA 录取');
    assert(b && b.planId === 'PA' && b.prefOrder === 2, '710 分考生应通过第 2 志愿录取到 PA');
    assert(pa.minScore === 690, 'PA 最低录取分应为 690，实际 ' + pa.minScore);
    assert(pa.lastAdmitted && pa.lastAdmitted.studentId === 'B1', 'PA 末位考生应为 B1');
    assert(pa.lastAdmitted.score === 710 && pa.lastAdmitted.prefOrder === 2, '末位考生应为 710 分第 2 志愿');
    return 'C1(690) 先录取，B1(710) 后录取；最低分 690、末位 B1（710，第2志愿）';
  }

  function s03() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, total: 2 });
    plan(ds, 'PA', 'H1', 3, 'unified', 1);
    plan(ds, 'PB', 'H1', 3, 'unified', 1);
    student(ds, 'T5', 'J1', 690, 5);
    student(ds, 'T2', 'J1', 690, 2);
    student(ds, 'T9', 'J1', 695, 1);
    pref(ds, 'T5', 3, 1, 'PA');
    pref(ds, 'T2', 3, 1, 'PA');
    pref(ds, 'T9', 3, 1, 'PB');

    var r = EngineRef.run(ds, PARAMS, {});
    var a = admissionOf(r, 'T2');
    assert(a && a.planId === 'PA', '同分时应由同分序号小的 T2 录取');
    assert(!admissionOf(r, 'T5'), '同分序号大的 T5 不应录取');
    assert(!!admissionOf(r, 'T9'), '更高分考生 T9 应录取');
    return 'T9(695) 先录取；同分 690 时 tieNo=2 的 T2 优先于 tieNo=5 的 T5';
  }

  function s04() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, total: 4 });
    plan(ds, 'PA', 'H1', 3, 'unified', 4);
    student(ds, 'B700', 'J1', 700);
    student(ds, 'B699', 'J1', 699);
    student(ds, 'B660', 'J1', 660);
    student(ds, 'B600', 'J1', 600);
    student(ds, 'B599', 'J1', 599);
    ['B700', 'B699', 'B660', 'B600', 'B599'].forEach(function (sid) {
      pref(ds, sid, 3, 1, 'PA');
    });

    var r = EngineRef.run(ds, PARAMS, {});
    assert(r.stats.admittedCount === 4, '应录取 4 人，实际 ' + r.stats.admittedCount);
    assert(!!admissionOf(r, 'B700'), '等于 G1=700 应进入第一梯度并录取');
    assert(!!admissionOf(r, 'B660'), '等于第二梯度线 660 应进入第二梯度并录取');
    assert(!!admissionOf(r, 'B600'), '等于 L=600 应可参与录取');
    assert(!admissionOf(r, 'B599'), '低于 L 1 分不应参与录取');
    var o = outcomeOf(r, 'B599');
    assert(o.reason.indexOf('最低控制线') >= 0, 'B599 应给出低于最低控制线的解释');
    return '700/660/600 边界分数均可录取，599 分不参与，原因可解释';
  }

  function s05() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, self: true, total: 1 });
    plan(ds, 'PS', 'H1', 1, 'self_admission', 1, 650);
    student(ds, 'Q1', 'J1', 700);
    student(ds, 'Q2', 'J1', 680);
    student(ds, 'Q3', 'J1', 720);
    student(ds, 'Q4', 'J1', 640);
    qual(ds, 'Q1', 'H1', 1);
    qual(ds, 'Q2', 'H1', 2);
    qual(ds, 'Q3', 'H1', 3, false);
    qual(ds, 'Q4', 'H1', 4);
    ['Q1', 'Q2', 'Q3', 'Q4'].forEach(function (sid) { pref(ds, sid, 1, 1, 'PS'); });

    var r = EngineRef.run(ds, PARAMS, {});
    assert(admissionOf(r, 'Q1') && !admissionOf(r, 'Q2'), '应按考核排名录取 Q1');
    assert(!admissionOf(r, 'Q3'), '未获资格者不应录取');
    assert(!admissionOf(r, 'Q4'), '低于计划控制线者不应录取');
    assert(outcomeOf(r, 'Q3').trail[0].reason.indexOf('资格') >= 0, 'Q3 应提示资格不符');
    assert(outcomeOf(r, 'Q4').trail[0].reason.indexOf('控制线') >= 0, 'Q4 应提示低于控制线');
    return '资格 + 控制线 + 考核排名三项条件同时校验，Q1 录取';
  }

  function s06() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, quota: true, total: 4 });
    plan(ds, 'P2', 'H1', 2, 'quota_allocation', 1, 600, 'J1');
    plan(ds, 'P3', 'H1', 3, 'unified', 2);
    student(ds, 'A', 'J1', 700);
    student(ds, 'B', 'J1', 710);
    student(ds, 'C', 'J1', 690);
    pref(ds, 'A', 2, 1, 'P2');
    pref(ds, 'A', 3, 1, 'P3');
    pref(ds, 'B', 2, 1, 'P2');
    pref(ds, 'B', 3, 1, 'P3');
    pref(ds, 'C', 3, 1, 'P3');

    var r = EngineRef.run(ds, PARAMS, {});
    assert(admissionOf(r, 'B').batch === 2, 'B 应在前批（第二批）录取');
    assert(admissionOf(r, 'A').batch === 3, 'A 前批落选后应继续第三批');
    assert(planStatOf(r, 'P3').admitted === 2, '前批已录取者不应占用第三批名额，P3 应为 2 人');
    return 'B 第二批录取后退出；A 前批落选进入第三批，P3 名额未被前批录取者占用';
  }

  function s07() {
    var ds = empty();
    junior(ds, 'J1');
    junior(ds, 'J2');
    senior(ds, 'H1', { batch: 3, quota: true, total: 3 });
    plan(ds, 'PQ1', 'H1', 2, 'quota_allocation', 1, 600, 'J1');
    plan(ds, 'PQ2', 'H1', 2, 'quota_allocation', 1, 600, 'J2');
    student(ds, 'X1', 'J1', 690);
    student(ds, 'Y1', 'J2', 610);
    student(ds, 'Y2', 'J2', 600);
    pref(ds, 'X1', 2, 1, 'PQ2');
    pref(ds, 'Y1', 2, 1, 'PQ2');
    pref(ds, 'Y2', 2, 1, 'PQ2');

    var r = EngineRef.run(ds, PARAMS, {});
    assert(!admissionOf(r, 'X1'), 'J1 考生不能竞争 J2 的名额');
    assert(admissionOf(r, 'Y1') && admissionOf(r, 'Y1').planId === 'PQ2', 'J2 高分考生应录取到 PQ2');
    assert(planStatOf(r, 'PQ1').admitted === 0, 'J1 的名额不应被 J2 考生挤占');
    assert(outcomeOf(r, 'X1').trail[0].reason.indexOf('非该初中名额') >= 0, 'X1 应提示名额隔离');
    return 'X1(690) 因非本初中名额落选；PQ1 零录取，名额未被挤占';
  }

  function s08() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, self: true, quota: true, total: 5 });
    plan(ds, 'PS', 'H1', 1, 'self_admission', 2);
    plan(ds, 'PQ', 'H1', 2, 'quota_allocation', 2, 600, 'J1');
    plan(ds, 'PU', 'H1', 3, 'unified', 1);
    student(ds, 'S1', 'J1', 700);
    student(ds, 'S2', 'J1', 650);
    qual(ds, 'S1', 'H1', 1);
    pref(ds, 'S1', 1, 1, 'PS');
    pref(ds, 'S2', 3, 1, 'PU');

    var r = EngineRef.run(ds, PARAMS, {});
    var pu = planStatOf(r, 'PU');
    assert(pu.initial === 1, 'PU 初始名额应为 1');
    assert(pu.transferredIn === 3, '应转入 3 个名额（自招 1 + 名额分配 2），实际 ' + pu.transferredIn);
    assert(pu.effective === 4, 'PU 有效名额应为 4');
    assert(pu.admitted === 1 && pu.remaining === 3, 'PU 应录取 1 人、剩余 3');
    assert(r.transfers.length === 2, '结转流水应为 2 条，实际 ' + r.transfers.length);

    var r2 = EngineRef.run(ds, PARAMS, {});
    assert(r2.transfers.length === 2 && planStatOf(r2, 'PU').effective === 4, '重复运行不得再次增加名额');
    return '自招剩余 1 + 名额分配剩余 2 单次结转到第三批，有效名额 4；重复运行不叠加';
  }

  function s09() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, total: 7 });
    plan(ds, 'PA', 'H1', 3, 'unified', 5);
    plan(ds, 'PB', 'H1', 3, 'unified', 2);
    student(ds, 'S1', 'J1', 650);
    pref(ds, 'S1', 3, 1, 'PA');

    var r = EngineRef.run(ds, PARAMS, {});
    var pa = planStatOf(r, 'PA');
    var pb = planStatOf(r, 'PB');
    assert(pa.admitted === 1 && pa.remaining === 4, '不足额计划不应强行录满');
    assert(pb.admitted === 0 && pb.remaining === 2, '无人报考计划应保持零录取');
    assert(pb.minScore === null, '无人录取时最低分应为空值（界面显示"无"）');
    assert(pb.lastAdmitted === null, '无人录取时末位考生应为空');
    return 'PA 录取 1 人剩余 4；PB 零录取、最低分与末位考生均为空值';
  }

  function s10() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, total: 3 });
    plan(ds, 'PA', 'H1', 3, 'unified', 2);
    plan(ds, 'PB', 'H1', 3, 'unified', 1);
    student(ds, 'X', 'J1', 700);
    student(ds, 'Y', 'J1', 730);
    student(ds, 'Z', 'J1', 740);
    pref(ds, 'X', 3, 1, 'PA');
    pref(ds, 'Z', 3, 1, 'PB');
    pref(ds, 'Y', 3, 1, 'PB');
    pref(ds, 'Y', 3, 2, 'PA');

    var r = EngineRef.run(ds, PARAMS, {});
    var pa = planStatOf(r, 'PA');
    assert(pa.minScore === 700, '最低录取分应为 700，实际 ' + pa.minScore);
    assert(pa.lastAdmitted.studentId === 'Y', '末位考生应为 Y');
    assert(pa.lastAdmitted.score === 730 && pa.lastAdmitted.prefOrder === 2, '末位考生应为 730 分第 2 志愿');
    assert(pa.lastAdmitted.score !== pa.minScore, '末位考生分数不应与最低录取分混算');
    return '最低录取分 700（X），末位考生 Y（730，第2志愿），二者分别计算';
  }

  function s11() {
    var ds = empty();
    junior(ds, 'J1');
    senior(ds, 'H1', { batch: 3, total: 1 });
    plan(ds, 'PA', 'H1', 3, 'unified', 1);
    student(ds, 'D1', 'J1', 700, 1);
    student(ds, 'D1', 'J1', 680, 1);
    student(ds, 'D2', 'J1', 1000, 2);
    student(ds, 'D3', 'J1', 690, 1);
    student(ds, 'D4', 'J1', 700, 1);
    pref(ds, 'D1', 3, 1, 'PA');
    pref(ds, 'D1', 3, 2, 'PA');
    pref(ds, 'D2', 3, 1, 'PX');

    var v = DBRef.validate(ds);
    assert(!v.ok, '异常数据应校验失败');
    assert(v.errors.length >= 5, '应至少发现 5 类错误，实际 ' + v.errors.length + '：' + v.errors.join('；'));
    var text = v.errors.join('；');
    assert(text.indexOf('考生编号重复') >= 0, '应识别重复考生');
    assert(text.indexOf('总分非法') >= 0, '应识别非法分数');
    assert(text.indexOf('同分序号重复') >= 0, '应识别重复同分序号');
    assert(text.indexOf('重复填报同一计划') >= 0, '应识别重复志愿');
    assert(text.indexOf('不存在计划') >= 0, '应识别无效计划');
    return '发现 ' + v.errors.length + ' 项异常：重复考生、非法分数、重复同分序号、重复志愿、无效计划';
  }

  function s12() {
    var ds = fixture();
    var r1 = EngineRef.run(ds, PARAMS, {});
    var r2 = EngineRef.run(ds, PARAMS, {});
    var key = function (r) {
      return r.admissions.map(function (a) {
        return [a.studentId, a.planId, a.batch, a.prefOrder, a.score].join(':');
      }).join('|');
    };
    assert(key(r1) === key(r2), '同一数据快照两次运行结果应完全一致');
    assert(r1.admissions.length === r2.admissions.length, '重复运行不应叠加旧录取');
    assert(r1.transfers.length === r2.transfers.length, '重复运行不应叠加结转');
    return '同一快照两次运行结果一致，录取 ' + r1.admissions.length + ' 条，无叠加';
  }

  function s13() {
    var ds = fixture();
    var r = EngineRef.run(ds, PARAMS, {});
    assert(r.constraints.length === 5, '应校验 5 条硬约束');
    r.constraints.forEach(function (c) {
      assert(c.ok, c.id + ' ' + c.name + ' 未通过：' + c.detail);
    });
    assert(r.violations.length === 0, '违规数应为 0，实际 ' + r.violations.length);
    return '5 条硬约束全部通过，违规数 0';
  }

  var CASES = [
    ['S01', '梯度优先：高梯度后志愿优先于低梯度前志愿', s01],
    ['S02', '同梯度志愿优先：低分第一志愿优于高分第二志愿', s02],
    ['S03', '分数与同分顺序：总分降序、同分序号升序', s03],
    ['S04', '边界分数：等于控制线与梯度线可进入对应范围', s04],
    ['S05', '自主招生：资格 + 控制线 + 考核排名', s05],
    ['S06', '跨批次排除：前批录取退出，前批落选可继续', s06],
    ['S07', '名额分配隔离：只能竞争所属初中的名额', s07],
    ['S08', '名额结转：余额并入指定统招计划且只结转一次', s08],
    ['S09', '不足额与空结果：不强行录满', s09],
    ['S10', '统计口径差异：末位考生分数与最低录取分分列', s10],
    ['S11', '异常输入：重复考生、非法分数、重复志愿、无效计划', s11],
    ['S12', '可重复运行：同一快照结果一致、不叠加旧录取', s12],
    ['S13', '系统硬约束：5 条同时满足', s13]
  ];

  function runAll() {
    return CASES.map(function (c) {
      return check(c[0], c[1], c[2]);
    });
  }

  function runOne(code) {
    for (var i = 0; i < CASES.length; i++) {
      if (CASES[i][0] === code) return check(CASES[i][0], CASES[i][1], CASES[i][2]);
    }
    throw new Error('未知测试编号：' + code);
  }

  var Test = {
    PARAMS: PARAMS,
    fixture: fixture,
    fixtureExpectations: fixtureExpectations,
    runAll: runAll,
    runOne: runOne
  };

  global.Test = Test;
  if (typeof module !== 'undefined' && module.exports) module.exports = Test;
})(typeof window !== 'undefined' ? window : globalThis);
