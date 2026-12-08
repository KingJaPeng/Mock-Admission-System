/* ============================================================
 * engine.js — 核心投档引擎（浏览器原型版）
 * 优先级：批次 → 梯度 → 志愿序号 → 总分降序 → 同分序号升序
 * 硬约束：每人最多录取一次；每计划录取 ≤ 有效名额；录取必对应有效志愿；
 *         名额守恒；汇总与明细一致。
 * 定位：课程早期的浏览器独立原型；正式版本见 src/main/java/com/gzadmission/engine/AdmissionEngine.java
 * 浏览器：window.Engine  |  Node：module.exports
 * ============================================================ */
(function (root, factory) {
  const api = factory(typeof module !== 'undefined' && module.exports
    ? require('./db.js') : (root.DB || {}));
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis, function (DB) {
  'use strict';

  // 梯度：1=[G1,∞)，2=[G1-Δ,G1)，3=[G1-2Δ,G1-Δ)…… 最后一档截至 L；低于 L 返回 0
  function calcTier(score, G1, delta, L) {
    if (score < L) return 0;
    if (score >= G1) return 1;
    return 1 + Math.ceil((G1 - score) / delta);
  }

  function maxTier(G1, delta, L) {
    return calcTier(L, G1, delta, L);
  }

  function runParams(params) {
    return {
      year: Number(params.year) || 2026,
      L: Number(params.L),
      G1: Number(params.G1),
      delta: Number(params.delta),
      upToBatch: params.upToBatch ? Number(params.upToBatch) : 4
    };
  }

  function validateParams(params, ds) {
    const issues = [];
    const P = runParams(params);
    if (!Number.isInteger(P.L) || P.L < 0 || P.L > 900) issues.push({ level: 'error', message: '控制线 L 必须是 0–900 的整数' });
    if (!Number.isInteger(P.G1) || P.G1 < 0 || P.G1 > 900) issues.push({ level: 'error', message: '第一梯度线 G₁ 必须是 0–900 的整数' });
    if (!Number.isInteger(P.delta) || P.delta <= 0) issues.push({ level: 'error', message: '梯度间隔 Δ 必须是正整数' });
    if (P.L > P.G1) issues.push({ level: 'error', message: '控制线 L 不能高于第一梯度线 G₁' });
    if (ds) {
      const check = (DB && DB.validate) ? DB.validate(ds) : { ok: true, issues: [] };
      check.issues.forEach(i => issues.push(i));
      if (ds.meta && ds.meta.year && Number(ds.meta.year) !== P.year)
        issues.push({ level: 'warn', message: `数据年度(${ds.meta.year})与运行年度(${P.year})不一致` });
    }
    return { ok: !issues.some(i => i.level === 'error'), issues };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function effectiveControlLine(plan, L) {
    const c = Number(plan.control_line || 0);
    return c > 0 ? Math.max(c, L) : L; // 计划控制线不得低于 L
  }

  function run(params, dataset, options) {
    const P = runParams(params);
    const opt = Object.assign({ recordSkips: true }, options || {});
    const t0 = Date.now();
    const ds = clone(dataset);

    // ---------- 索引 ----------
    const planById = new Map(ds.plans.map(pl => [pl.plan_id, pl]));
    const studentById = new Map(ds.students.map(st => [st.student_id, st]));
    const qualMap = new Map(); // studentId|schoolId -> qual
    ds.qualifications.forEach(q => {
      if (q.qualified) qualMap.set(q.student_id + '|' + q.school_id, q);
    });
    const prefsByStudentBatch = new Map();
    const prefsByPlan = new Map();
    ds.preferences.forEach(pr => {
      const k = pr.student_id + '|' + pr.batch;
      if (!prefsByStudentBatch.has(k)) prefsByStudentBatch.set(k, []);
      prefsByStudentBatch.get(k).push(pr);
      if (!prefsByPlan.has(pr.target_plan_id)) prefsByPlan.set(pr.target_plan_id, []);
      prefsByPlan.get(pr.target_plan_id).push(pr);
    });

    // ---------- 状态 ----------
    const pstate = new Map();
    ds.plans.forEach(pl => pstate.set(pl.plan_id, {
      plan: pl, quota: pl.initial_quota, admitted: [],
      transferIn: 0, transferOut: 0, transfersDone: new Set()
    }));
    const sstate = new Map();
    ds.students.forEach(st => sstate.set(st.student_id, {
      student: st, tier: calcTier(st.total_score, P.G1, P.delta, P.L),
      admitted: null, prefTrace: []
    }));

    const admissions = [], logs = [], transfers = [];
    let placementOrder = 0, logOrder = 0, transferSeq = 0;

    function pushLog(studentId, planId, type, reason, before, after) {
      logs.push({
        log_id: 'L' + String(++logOrder).padStart(5, '0'),
        placement_order: placementOrder,
        student_id: studentId || null, plan_id: planId || null,
        event_type: type, reason,
        quota_before: before, quota_after: after
      });
    }

    function admit(stId, planId, batch, prefOrder, reason) {
      const ps = pstate.get(planId), ss = sstate.get(stId);
      if (!ps || !ss || ss.admitted) return false;
      if (ps.quota <= 0) return false;
      ps.quota -= 1;
      ss.admitted = planId;
      placementOrder += 1;
      const rec = {
        result_id: 'R' + String(placementOrder).padStart(5, '0'),
        run_id: null, student_id: stId, plan_id: planId, batch, pref_order: prefOrder,
        placement_order: placementOrder, score: ss.student.total_score,
        tie_break_no: ss.student.tie_break_no
      };
      ps.admitted.push(rec);
      admissions.push(rec);
      pushLog(stId, planId, 'admit', reason, ps.quota + 1, ps.quota);
      return true;
    }

    function skip(stId, planId, reason) {
      if (!opt.recordSkips) return;
      const ps = pstate.get(planId);
      pushLog(stId, planId, 'skip', reason, ps ? ps.quota : 0, ps ? ps.quota : 0);
    }

    function sortedStudents(pool) {
      return pool.slice().sort((a, b) =>
        b.student.total_score - a.student.total_score ||
        a.student.tie_break_no - b.student.tie_break_no ||
        a.student.student_id.localeCompare(b.student.student_id));
    }

    // ---------- 批次 1：自主招生（按考核排名） ----------
    function runBatch1() {
      const plans = ds.plans.filter(pl => pl.batch === 1).sort((a, b) => a.plan_id.localeCompare(b.plan_id));
      plans.forEach(pl => {
        const ps = pstate.get(pl.plan_id);
        const line = effectiveControlLine(pl, P.L);
        const prefs = (prefsByPlan.get(pl.plan_id) || []).slice()
          .sort((a, b) => a.pref_order - b.pref_order || a.student_id.localeCompare(b.student_id));
        const candidates = [];
        prefs.forEach(pr => {
          const ss = sstate.get(pr.student_id);
          if (!ss) return;
          const rejected = (reason) => {
            ss.prefTrace.push({ batch: 1, plan_id: pl.plan_id, order: pr.pref_order, result: 'skip', reason });
            skip(pr.student_id, pl.plan_id, reason);
          };
          if (ss.admitted) { rejected('前序志愿已录取，退出本批'); return; }
          if (ss.tier === 0) { rejected(`总分 ${ss.student.total_score} 低于控制线 ${P.L}`); return; }
          if (ss.student.total_score < line) { rejected(`未达该计划控制线 ${line}`); return; }
          const qual = qualMap.get(pr.student_id + '|' + pl.school_id);
          if (!qual) { rejected('未获该校自主招生资格'); return; }
          candidates.push({ ss, pr, qual });
        });
        // 按考核排名升序录取；排名唯一，同排名以总分/同分序号/编号兜底
        candidates.sort((a, b) =>
          a.qual.assessment_rank - b.qual.assessment_rank ||
          b.ss.student.total_score - a.ss.student.total_score ||
          a.ss.student.student_id.localeCompare(b.ss.student.student_id));
        candidates.forEach(c => {
          if (ps.quota > 0 && !c.ss.admitted) {
            admit(c.ss.student.student_id, pl.plan_id, 1, c.pr.pref_order,
              `自主招生考核排名 ${c.qual.assessment_rank}`);
            c.ss.prefTrace.push({ batch: 1, plan_id: pl.plan_id, order: c.pr.pref_order,
              result: 'admit', reason: '按考核排名录取' });
          } else {
            const r = '计划已满';
            c.ss.prefTrace.push({ batch: 1, plan_id: pl.plan_id, order: c.pr.pref_order, result: 'skip', reason: r });
            skip(c.ss.student.student_id, pl.plan_id, r);
          }
        });
      });
    }

    // ---------- 批次 2/3/4：梯度 → 志愿 → 计划内按分数排序 ----------
    function runUnifiedBatch(batch) {
      const plans = ds.plans.filter(pl => pl.batch === batch).sort((a, b) => a.plan_id.localeCompare(b.plan_id));
      const prefLimit = batch === 2 ? 3 : 6;
      const T = maxTier(P.G1, P.delta, P.L);
      for (let tier = 1; tier <= T; tier++) {
        for (let order = 1; order <= prefLimit; order++) {
          plans.forEach(pl => {
            const ps = pstate.get(pl.plan_id);
            const line = effectiveControlLine(pl, P.L);
            let pool = (prefsByPlan.get(pl.plan_id) || []).filter(x =>
              x.pref_order === order && x.batch === batch);
            pool = pool.map(pr => ({ pr, ss: sstate.get(pr.student_id) }))
              .filter(x => x.ss && !x.ss.admitted && x.ss.tier === tier);
            // 第二批：名额分配隔离，只能竞争所属初中的名额
            if (batch === 2) pool = pool.filter(x => x.ss.student.junior_school_id === pl.quota_junior_id);
            pool = pool.filter(x => x.ss.student.total_score >= line);
            if (pool.length === 0) return;
            const ordered = sortedStudents(pool.map(x => x.ss));

            // 先对不满足条件者记录跳过原因
            (prefsByPlan.get(pl.plan_id) || []).filter(x => x.pref_order === order && x.batch === batch).forEach(pr => {
              const ss = sstate.get(pr.student_id);
              if (!ss || ss.admitted || ss.tier !== tier) return;
              let reason = null;
              if (batch === 2 && ss.student.junior_school_id !== pl.quota_junior_id)
                reason = '该名额只面向其他初中，不可跨校竞争';
              else if (ss.tier === 0) reason = `总分 ${ss.student.total_score} 低于控制线 ${P.L}`;
              else if (ss.student.total_score < line) reason = `未达该计划控制线 ${line}`;
              if (reason) {
                ss.prefTrace.push({ batch, plan_id: pl.plan_id, order, result: 'skip', reason });
                skip(pr.student_id, pl.plan_id, reason);
              }
            });

            ordered.forEach(ss => {
              const pr = pool.find(x => x.ss.student.student_id === ss.student.student_id).pr;
              if (ps.quota <= 0) {
                const r = '计划已满';
                ss.prefTrace.push({ batch, plan_id: pl.plan_id, order, result: 'skip', reason: r });
                skip(ss.student.student_id, pl.plan_id, r);
                return;
              }
              admit(ss.student.student_id, pl.plan_id, batch, order,
                `第${tier}梯度·第${order}志愿·总分${ss.student.total_score}/同分序号${ss.student.tie_break_no}`);
              ss.prefTrace.push({ batch, plan_id: pl.plan_id, order, result: 'admit', reason: '按梯度-志愿-分数录取' });
            });
          });
        }
      }
    }

    // ---------- 结转：来源批次剩余名额 → 本校指定统招计划（只转一次） ----------
    function carryOver(batch) {
      const plans = ds.plans.filter(pl => pl.batch === batch).sort((a, b) => a.plan_id.localeCompare(b.plan_id));
      plans.forEach(pl => {
        const ps = pstate.get(pl.plan_id);
        if (!pl.transfer_to_plan || ps.quota <= 0) return;
        if (ps.transfersDone.has(pl.plan_id)) return;
        const target = pstate.get(pl.transfer_to_plan);
        if (!target) return;
        const amount = ps.quota;
        ps.transfersDone.add(pl.plan_id);
        ps.transferOut += amount;
        ps.quota = 0;
        target.transferIn += amount;
        target.quota += amount;
        transferSeq += 1;
        transfers.push({
          transfer_id: 'T' + String(transferSeq).padStart(3, '0'),
          batch, from_plan_id: pl.plan_id, to_plan_id: pl.transfer_to_plan,
          amount, transfer_seq: transferSeq,
          reason: batch === 2 ? '第二批各初中剩余名额汇总后结转' : '第一批未完成名额结转'
        });
      });
    }

    // ---------- 执行 ----------
    const executedBatches = [];
    if (P.upToBatch >= 1) { runBatch1(); carryOver(1); executedBatches.push(1); }
    if (P.upToBatch >= 2) { runUnifiedBatch(2); carryOver(2); executedBatches.push(2); }
    if (P.upToBatch >= 3) { runUnifiedBatch(3); executedBatches.push(3); }
    if (P.upToBatch >= 4) { runUnifiedBatch(4); executedBatches.push(4); }

    // ---------- 结果汇总 ----------
    const balances = [];
    ds.plans.forEach(pl => {
      const ps = pstate.get(pl.plan_id);
      const list = ps.admitted.slice().sort((a, b) => a.placement_order - b.placement_order);
      const effective = pl.initial_quota + ps.transferIn - ps.transferOut;
      balances.push({
        plan_id: pl.plan_id, school_id: pl.school_id, batch: pl.batch, category: pl.category,
        quota_junior_id: pl.quota_junior_id,
        initial: pl.initial_quota, transfer_in: ps.transferIn, transfer_out: ps.transferOut,
        effective, admitted: list.length, remaining: effective - list.length,
        min_score: list.length ? Math.min.apply(null, list.map(r => r.score)) : null,
        last_admitted: list.length ? {
          student_id: list[list.length - 1].student_id,
          score: list[list.length - 1].score,
          pref_order: list[list.length - 1].pref_order,
          tie_break_no: list[list.length - 1].tie_break_no,
          placement_order: list[list.length - 1].placement_order
        } : null,
        admitted_list: list.map(r => r.student_id)
      });
    });

    const unadmitted = [];
    ds.students.forEach(st => {
      const ss = sstate.get(st.student_id);
      if (ss.admitted) return;
      let reason;
      if (ss.tier === 0) reason = `总分 ${st.total_score} 低于全市控制线 ${P.L}`;
      else if (!prefsByStudentBatch.has(st.student_id + '|1') &&
               !prefsByStudentBatch.has(st.student_id + '|2') &&
               !prefsByStudentBatch.has(st.student_id + '|3') &&
               !prefsByStudentBatch.has(st.student_id + '|4')) reason = '未填报任何有效志愿';
      else {
        const traces = ss.prefTrace.filter(t => t.result === 'skip');
        const full = traces.find(t => /满/.test(t.reason));
        reason = full ? '所填计划均已满额' : (traces.length ? traces[traces.length - 1].reason : '所有志愿均未满足录取条件');
      }
      unadmitted.push({
        student_id: st.student_id, student_name: st.student_name,
        junior_school_id: st.junior_school_id, score: st.total_score,
        tier: ss.tier, reason, prefTrace: ss.prefTrace
      });
    });

    const admittedSet = new Set(admissions.map(a => a.student_id));
    const totalEffective = balances.reduce((s, b) => s + b.effective, 0);
    const totalInitial = ds.plans.reduce((s, pl) => s + pl.initial_quota, 0);
    const batchStats = [1, 2, 3, 4].map(b => ({
      batch: b, admitted: admissions.filter(a => a.batch === b).length,
      plans: ds.plans.filter(pl => pl.batch === b).length
    }));
    const tierStats = [];
    for (let t = 0; t <= maxTier(P.G1, P.delta, P.L); t++) {
      const group = ds.students.filter(st => calcTier(st.total_score, P.G1, P.delta, P.L) === t);
      tierStats.push({
        tier: t, candidates: group.length,
        admitted: group.filter(st => admittedSet.has(st.student_id)).length
      });
    }
    const scoreBands = [];
    for (let lo = 500; lo < 900; lo += 50) {
      const hi = lo + 49;
      const group = ds.students.filter(st => st.total_score >= lo && st.total_score <= hi);
      scoreBands.push({
        label: lo + '-' + hi, candidates: group.length,
        admitted: group.filter(st => admittedSet.has(st.student_id)).length
      });
    }

    // ---------- 硬约束断言 ----------
    const violations = [];
    admissions.forEach(a => {
      if (!prefsByStudentBatch.has(a.student_id + '|' + a.batch) ||
          !ds.preferences.some(pr => pr.student_id === a.student_id && pr.batch === a.batch &&
            pr.pref_order === a.pref_order && pr.target_plan_id === a.plan_id))
        violations.push(`录取 ${a.student_id}->${a.plan_id} 无对应有效志愿`);
    });
    if (admittedSet.size !== admissions.length) violations.push('存在重复录取');
    balances.forEach(b => {
      if (b.admitted > b.effective) violations.push(`计划 ${b.plan_id} 超额录取`);
      if (b.effective !== b.initial + b.transfer_in - b.transfer_out) violations.push(`计划 ${b.plan_id} 名额不守恒`);
      if (b.effective - b.admitted !== b.remaining) violations.push(`计划 ${b.plan_id} 余额计算错误`);
    });
    if (admissions.length + unadmitted.length !== ds.students.length) violations.push('汇总与明细人数不一致');

    const dataVersion = DB && DB.snapshotHash ? DB.snapshotHash(dataset) : 'v0';
    const result = {
      run_id: 'RUN-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e4).toString(10),
      params: P, dataVersion, executedBatches,
      admissions, logs, transfers, balances, unadmitted, violations,
      summary: {
        totalStudents: ds.students.length,
        admitted: admissions.length,
        unadmitted: unadmitted.length,
        minAdmittedScore: admissions.length ? Math.min.apply(null, admissions.map(a => a.score)) : null,
        totalInitialPlan: totalInitial,
        totalEffectivePlan: totalEffective,
        completionRate: totalEffective ? +(admissions.length / totalEffective * 100).toFixed(2) : 0,
        batchStats, tierStats, scoreBands,
        elapsedMs: Date.now() - t0
      },
      generatedAt: new Date().toISOString()
    };
    admissions.forEach(a => { a.run_id = result.run_id; });
    return result;
  }

  return { calcTier, maxTier, validateParams, run };
});
