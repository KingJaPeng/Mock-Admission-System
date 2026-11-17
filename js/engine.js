/**
 * 核心投档引擎（纯函数）。
 * 顺序：批次 -> 梯度（高到低）-> 志愿序号（1..N）-> 总分（降序）-> 同分序号（升序）。
 * 不按考生逐个扫描全部志愿。
 */
(function (global) {
  'use strict';

  var BATCH_PREF_LIMIT = { 1: 1, 2: 3, 3: 6, 4: 6 };

  function num(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : fallback;
  }

  function normalizeParams(params) {
    params = params || {};
    var L = num(params.L, 492);
    var G1 = num(params.G1, 712);
    var delta = num(params.delta, 40);
    if (delta <= 0) delta = 40;
    if (G1 < L) G1 = L;
    return { year: num(params.year, 2026), L: L, G1: G1, delta: delta };
  }

  /** 分数所属梯度：1 为最高；低于 L 返回 null。等于梯度线归入较高梯度。 */
  function tierOf(score, params) {
    var p = normalizeParams(params);
    if (score < p.L) return null;
    if (score >= p.G1) return 1;
    return Math.ceil((p.G1 - score) / p.delta) + 1;
  }

  function tierCount(params) {
    var p = normalizeParams(params);
    return Math.max(1, Math.ceil((p.G1 - p.L) / p.delta) + 1);
  }

  function tierLines(params) {
    var p = normalizeParams(params);
    var count = tierCount(p);
    var out = [];
    for (var k = 1; k <= count; k++) {
      var hi = p.G1 - (k - 1) * p.delta;
      var lo = (k === count) ? p.L : p.G1 - k * p.delta;
      var label;
      if (k === 1) label = '第1梯度 ≥ ' + hi;
      else label = '第' + k + '梯度 [' + lo + ', ' + hi + ')';
      out.push({ tier: k, min: lo, max: hi, label: label });
    }
    return out;
  }

  function stableHash(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return ('00000000' + (h >>> 0).toString(16)).slice(-8);
  }

  function datasetVersion(dataset) {
    if (!dataset) return '';
    try {
      var parts = [];
      (dataset.juniors || []).forEach(function (j) { parts.push(['J', j.id, j.name].join(':')); });
      (dataset.seniors || []).forEach(function (s) {
        parts.push(['H', s.id, s.name, s.batch, s.hasSelfAdmission ? 1 : 0, s.hasQuotaAllocation ? 1 : 0, s.totalPlan].join(':'));
      });
      (dataset.students || []).forEach(function (s) {
        parts.push(['S', s.id, s.juniorId, s.score, s.tieNo].join(':'));
      });
      (dataset.plans || []).forEach(function (p) {
        parts.push(['P', p.id, p.schoolId, p.batch, p.category, p.initialQuota, p.controlLine, p.quotaJuniorId || ''].join(':'));
      });
      (dataset.qualifications || []).forEach(function (q) {
        parts.push(['Q', q.studentId, q.schoolId, q.qualified ? 1 : 0, q.rank].join(':'));
      });
      (dataset.preferences || []).forEach(function (p) {
        parts.push(['F', p.studentId, p.batch, p.order, p.planId].join(':'));
      });
      parts.sort();
      return stableHash(parts.join('|'));
    } catch (e) {
      return '';
    }
  }

  function runSeq() {
    return 'R' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + Math.floor(Math.random() * 900 + 100);
  }

  /**
   * 执行一次完整或分批投档。
   * @param {Object} dataset 数据集（不会被修改）
   * @param {Object} params { year, L, G1, delta }
   * @param {Object} options { maxBatch: 1..4 }
   */
  function run(dataset, params, options) {
    options = options || {};
    var maxBatch = Math.min(4, Math.max(1, options.maxBatch || 4));
    var p = normalizeParams(params);
    var year = p.year;

    var students = (dataset.students || []).slice();
    var plans = (dataset.plans || []).slice();
    var prefs = (dataset.preferences || []).slice();

    var studentMap = {};
    students.forEach(function (s) { studentMap[s.id] = s; });

    var schoolMap = {};
    (dataset.juniors || []).forEach(function (j) { schoolMap[j.id] = { id: j.id, name: j.name, kind: 'junior' }; });
    (dataset.seniors || []).forEach(function (s) {
      schoolMap[s.id] = { id: s.id, name: s.name, kind: 'senior', batch: s.batch };
    });

    var planMap = {};
    plans.forEach(function (pl) { planMap[pl.id] = pl; });

    var planState = {};
    plans.forEach(function (pl) {
      planState[pl.id] = {
        initial: num(pl.initialQuota, 0),
        transferredIn: 0,
        transferredOut: 0,
        admitted: 0,
        remaining: num(pl.initialQuota, 0)
      };
    });

    var prefByBatchOrder = { 1: {}, 2: {}, 3: {}, 4: {} };
    var prefsByStudent = {};
    prefs.forEach(function (pr) {
      if (!pr || !pr.studentId) return;
      (prefsByStudent[pr.studentId] = prefsByStudent[pr.studentId] || []).push(pr);
      var byOrder = prefByBatchOrder[pr.batch];
      if (!byOrder) return;
      (byOrder[pr.order] = byOrder[pr.order] || []).push(pr);
    });

    Object.keys(prefsByStudent).forEach(function (sid) {
      prefsByStudent[sid].sort(function (a, b) {
        return a.batch - b.batch || a.order - b.order;
      });
    });

    var qualMap = {};
    (dataset.qualifications || []).forEach(function (q) {
      qualMap[q.studentId + '|' + q.schoolId] = q;
    });

    var admitted = {};
    var admissions = [];
    var logs = [];
    var transfers = [];
    var skipMap = {};
    var orderSeq = 0;
    var transferSeq = 0;

    function markSkip(student, pref, reason) {
      if (!student || !pref) return;
      skipMap[student.id + '|' + pref.batch + '|' + pref.order] = reason;
    }

    function admit(student, plan, pref, reason) {
      if (!student || !plan) return;
      orderSeq++;
      var before = planState[plan.id].remaining;
      planState[plan.id].remaining = before - 1;
      planState[plan.id].admitted++;
      var record = {
        studentId: student.id,
        studentName: student.name,
        juniorId: student.juniorId,
        planId: plan.id,
        schoolId: plan.schoolId,
        schoolName: schoolMap[plan.schoolId] ? schoolMap[plan.schoolId].name : plan.schoolId,
        batch: plan.batch,
        category: plan.category,
        quotaJuniorId: plan.quotaJuniorId || null,
        prefOrder: pref.order,
        order: orderSeq,
        score: student.score,
        tieNo: student.tieNo
      };
      admissions.push(record);
      admitted[student.id] = record;
      logs.push({
        order: orderSeq,
        studentId: student.id,
        planId: plan.id,
        type: 'admit',
        reason: reason,
        quotaBefore: before,
        quotaAfter: planState[plan.id].remaining
      });
    }

    function sortCandidates(list) {
      return list.sort(function (a, b) {
        return (b.student.score - a.student.score) || (a.student.tieNo - b.student.tieNo);
      });
    }

    function planControl(plan) {
      return Math.max(p.L, num(plan.controlLine, p.L));
    }

    // ================= 第一批：自主招生 =================
    if (maxBatch >= 1) {
      plans.filter(function (pl) { return pl.batch === 1; }).forEach(function (plan) {
        var candidates = [];
        (prefByBatchOrder[1][1] || []).forEach(function (pr) {
          if (pr.planId !== plan.id) return;
          var st = studentMap[pr.studentId];
          if (!st || admitted[st.id]) return;
          if (st.score < planControl(plan)) {
            markSkip(st, pr, '低于该计划控制线');
            return;
          }
          var q = qualMap[st.id + '|' + plan.schoolId];
          if (!q || !q.qualified) {
            markSkip(st, pr, '不在自主招生资格名单');
            return;
          }
          candidates.push({ student: st, pref: pr, rank: num(q.rank, 999999) });
        });

        candidates.sort(function (a, b) {
          return (a.rank - b.rank) || (b.student.score - a.student.score) || (a.student.tieNo - b.student.tieNo);
        });

        candidates.forEach(function (c) {
          if (planState[plan.id].remaining > 0) {
            admit(c.student, plan, c.pref, '自主招生录取（考核排名第 ' + c.rank + '）');
          } else {
            markSkip(c.student, c.pref, '计划已满');
          }
        });
      });
    }

    // ================= 第二批：名额分配 =================
    function processQuota() {
      var quotaPlans = plans.filter(function (pl) { return pl.batch === 2; });
      var quotaPlanMap = {};
      quotaPlans.forEach(function (pl) { quotaPlanMap[pl.id] = pl; });
      var tiers = tierCount(p);

      for (var t = 1; t <= tiers; t++) {
        for (var o = 1; o <= BATCH_PREF_LIMIT[2]; o++) {
          var buckets = {};
          (prefByBatchOrder[2][o] || []).forEach(function (pr) {
            var plan = quotaPlanMap[pr.planId];
            if (!plan) return;
            var st = studentMap[pr.studentId];
            if (!st || admitted[st.id]) return;
            if (st.juniorId !== plan.quotaJuniorId) {
              markSkip(st, pr, '非该初中名额，不能竞争');
              return;
            }
            if (st.score < planControl(plan)) {
              markSkip(st, pr, st.score < p.L ? '低于最低控制线 L' : '低于该计划控制线');
              return;
            }
            if (tierOf(st.score, p) !== t) return;
            (buckets[plan.id] = buckets[plan.id] || []).push({ student: st, pref: pr });
          });

          Object.keys(buckets).forEach(function (planId) {
            var plan = quotaPlanMap[planId];
            sortCandidates(buckets[planId]).forEach(function (c) {
              if (planState[plan.id].remaining > 0) {
                admit(c.student, plan, c.pref, '名额分配录取（本初中名额，第 ' + c.pref.order + ' 志愿）');
              } else {
                markSkip(c.student, c.pref, '计划已满');
              }
            });
          });
        }
      }
    }

    if (maxBatch >= 2) processQuota();

    // ================= 名额结转（第一、二批剩余 -> 本校第三批统招） =================
    function unifiedPlanOf(schoolId, batch) {
      var found = null;
      plans.forEach(function (pl) {
        if (pl.schoolId === schoolId && pl.batch === batch && pl.category === 'unified') found = pl;
      });
      return found;
    }

    function transferOut(plan, target, amount, batch, meta) {
      if (amount <= 0) return;
      planState[plan.id].transferredOut += amount;
      planState[plan.id].remaining -= amount;
      planState[target.id].transferredIn += amount;
      planState[target.id].remaining += amount;
      transferSeq++;
      var row = {
        seq: transferSeq,
        batch: batch,
        fromPlanId: plan.id,
        fromSchoolId: plan.schoolId,
        toPlanId: target.id,
        amount: amount
      };
      if (meta) {
        Object.keys(meta).forEach(function (k) { row[k] = meta[k]; });
      }
      transfers.push(row);
    }

    if (maxBatch >= 2) {
      // 第一批：逐计划剩余
      plans.filter(function (pl) { return pl.batch === 1; }).forEach(function (plan) {
        var left = planState[plan.id].remaining;
        if (left <= 0) return;
        var target = unifiedPlanOf(plan.schoolId, 3);
        if (target) transferOut(plan, target, left, 1);
      });

      // 第二批：先按高中汇总各初中剩余，再一次性结转到本校第三批统招
      var schoolLeft = {};
      plans.filter(function (pl) { return pl.batch === 2; }).forEach(function (plan) {
        if (planState[plan.id].remaining > 0) {
          schoolLeft[plan.schoolId] = (schoolLeft[plan.schoolId] || 0) + planState[plan.id].remaining;
        }
      });
      Object.keys(schoolLeft).forEach(function (schoolId) {
        var target = unifiedPlanOf(schoolId, 3);
        if (!target) return;
        var total = schoolLeft[schoolId];
        plans.filter(function (pl) { return pl.batch === 2 && pl.schoolId === schoolId; }).forEach(function (plan) {
          var left = planState[plan.id].remaining;
          if (left > 0) {
            transferOut(plan, target, left, 2, { schoolId: schoolId, schoolRemaining: total, aggregated: true });
          }
        });
      });
    }

    // ================= 第三、四批：统招 =================
    function processUnified(batch) {
      var unifiedPlans = {};
      plans.forEach(function (pl) {
        if (pl.batch === batch && pl.category === 'unified') unifiedPlans[pl.id] = pl;
      });
      var tiers = tierCount(p);

      for (var t = 1; t <= tiers; t++) {
        for (var o = 1; o <= BATCH_PREF_LIMIT[batch]; o++) {
          var buckets = {};
          (prefByBatchOrder[batch][o] || []).forEach(function (pr) {
            var plan = unifiedPlans[pr.planId];
            if (!plan) return;
            var st = studentMap[pr.studentId];
            if (!st || admitted[st.id]) return;
            if (st.score < planControl(plan)) {
              markSkip(st, pr, st.score < p.L ? '低于最低控制线 L' : '低于该计划控制线');
              return;
            }
            if (tierOf(st.score, p) !== t) return;
            (buckets[plan.id] = buckets[plan.id] || []).push({ student: st, pref: pr });
          });

          Object.keys(buckets).forEach(function (planId) {
            var plan = unifiedPlans[planId];
            sortCandidates(buckets[planId]).forEach(function (c) {
              if (planState[plan.id].remaining > 0) {
                admit(c.student, plan, c.pref, '统招录取（第 ' + c.pref.order + ' 志愿）');
              } else {
                markSkip(c.student, c.pref, '计划已满');
              }
            });
          });
        }
      }
    }

    if (maxBatch >= 3) processUnified(3);
    if (maxBatch >= 4) processUnified(4);

    // ================= 考生志愿处理轨迹与落选原因 =================
    var studentOutcome = {};
    students.forEach(function (st) {
      var list = prefsByStudent[st.id] || [];
      var adm = admitted[st.id];
      var trail = [];
      list.forEach(function (pr) {
        var plan = planMap[pr.planId];
        if (!plan) return;
        if (pr.batch > maxBatch) {
          trail.push({
            batch: pr.batch,
            order: pr.order,
            planId: pr.planId,
            schoolId: plan.schoolId,
            schoolName: schoolMap[plan.schoolId] ? schoolMap[plan.schoolId].name : plan.schoolId,
            status: '未执行',
            reason: '该批次尚未执行'
          });
          return;
        }
        var status;
        var reason;
        if (adm && adm.planId === pr.planId && adm.batch === pr.batch && adm.prefOrder === pr.order) {
          status = '录取';
          reason = '按规则录取';
        } else if (adm && adm.batch < pr.batch) {
          status = '落选';
          reason = '前批已录取，退出后续批次';
        } else if (adm && adm.batch === pr.batch && adm.prefOrder < pr.order) {
          status = '落选';
          reason = '同批更靠前志愿已录取';
        } else if (adm) {
          status = '落选';
          reason = '已被其他志愿录取';
        } else {
          status = '落选';
          reason = skipMap[st.id + '|' + pr.batch + '|' + pr.order] || fallbackReason(st, plan, pr);
        }
        trail.push({
          batch: pr.batch,
          order: pr.order,
          planId: pr.planId,
          schoolId: plan.schoolId,
          schoolName: schoolMap[plan.schoolId] ? schoolMap[plan.schoolId].name : plan.schoolId,
          status: status,
          reason: reason
        });
      });

      var overall;
      if (adm) {
        overall = '已录取：' + (schoolMap[adm.schoolId] ? schoolMap[adm.schoolId].name : adm.schoolId) +
          '（第' + adm.batch + '批，第' + adm.prefOrder + '志愿）';
      } else if (!list.length) {
        overall = '未填报任何志愿';
      } else if (st.score < p.L) {
        overall = '未录取：总分低于全市最低控制线 L';
      } else {
        var firstReason = '';
        for (var i = 0; i < trail.length; i++) {
          if (trail[i].status === '落选') { firstReason = trail[i].reason; break; }
        }
        overall = '未录取：' + (firstReason || '全部志愿未被录取');
      }

      studentOutcome[st.id] = {
        studentId: st.id,
        studentName: st.name,
        juniorId: st.juniorId,
        score: st.score,
        tieNo: st.tieNo,
        tier: tierOf(st.score, p),
        admitted: !!adm,
        planId: adm ? adm.planId : null,
        schoolId: adm ? adm.schoolId : null,
        batch: adm ? adm.batch : null,
        prefOrder: adm ? adm.prefOrder : null,
        placementOrder: adm ? adm.order : null,
        reason: overall,
        trail: trail
      };
    });

    function fallbackReason(st, plan, pr) {
      if (st.score < p.L) return '总分低于最低控制线 L';
      if (st.score < planControl(plan)) return '低于该计划控制线';
      if (pr.batch === 1) {
        var q = qualMap[st.id + '|' + plan.schoolId];
        if (!q || !q.qualified) return '不在自主招生资格名单';
        return '考核排名未进入计划名额';
      }
      if (pr.batch === 2 && st.juniorId !== plan.quotaJuniorId) return '非该初中名额，不能竞争';
      if (planState[plan.id] && planState[plan.id].remaining <= 0) return '计划已满';
      return '同梯度志愿竞争中未进入计划';
    }

    // ================= 统计 =================
    var planStats = plans.map(function (pl) {
      var st = planState[pl.id];
      var list = admissions.filter(function (a) { return a.planId === pl.id; });
      var minScore = null;
      var last = null;
      list.forEach(function (a) {
        if (minScore === null || a.score < minScore) minScore = a.score;
        if (!last || a.order > last.order) last = a;
      });
      return {
        planId: pl.id,
        schoolId: pl.schoolId,
        schoolName: schoolMap[pl.schoolId] ? schoolMap[pl.schoolId].name : pl.schoolId,
        batch: pl.batch,
        category: pl.category,
        quotaJuniorId: pl.quotaJuniorId || null,
        quotaJuniorName: pl.quotaJuniorId && schoolMap[pl.quotaJuniorId] ? schoolMap[pl.quotaJuniorId].name : '',
        initial: st.initial,
        transferredIn: st.transferredIn,
        transferredOut: st.transferredOut,
        effective: st.initial + st.transferredIn - st.transferredOut,
        admitted: st.admitted,
        remaining: st.remaining,
        minScore: minScore,
        lastAdmitted: last ? {
          studentId: last.studentId,
          studentName: last.studentName,
          score: last.score,
          prefOrder: last.prefOrder,
          tieNo: last.tieNo,
          order: last.order
        } : null
      };
    });

    var admittedStudents = Object.keys(admitted).length;
    var effectiveTotal = 0;
    planStats.forEach(function (ps) { effectiveTotal += ps.effective; });

    var maxScore = 0;
    students.forEach(function (st) { if (st.score > maxScore) maxScore = st.score; });
    var bandStart = Math.floor(p.L / 20) * 20;
    if (maxScore < bandStart) maxScore = bandStart + 20;
    var distribution = [];
    for (var lo = bandStart; lo <= maxScore; lo += 20) {
      var hi = lo + 20;
      var count = 0;
      admissions.forEach(function (a) {
        if (a.score >= lo && a.score < hi) count++;
      });
      distribution.push({ min: lo, max: hi, label: lo + '–' + (hi - 1), count: count });
    }

    var batchStats = [1, 2, 3, 4].map(function (b) {
      var planCount = 0;
      var effective = 0;
      var admittedCount = 0;
      planStats.forEach(function (ps) {
        if (ps.batch !== b) return;
        planCount++;
        effective += ps.effective;
        admittedCount += ps.admitted;
      });
      return {
        batch: b,
        planCount: planCount,
        effective: effective,
        admitted: admittedCount,
        remaining: effective - admittedCount,
        completionRate: effective ? admittedCount / effective : 0
      };
    });

    var result = {
      runId: options.runId || runSeq(),
      createdAt: new Date().toISOString(),
      year: year,
      params: p,
      dataVersion: options.dataVersion || datasetVersion(dataset),
      maxBatch: maxBatch,
      tierLines: tierLines(p),
      admissions: admissions,
      logs: logs,
      transfers: transfers,
      planState: planState,
      planStats: planStats,
      studentOutcome: studentOutcome,
      stats: {
        studentCount: students.length,
        admittedCount: admittedStudents,
        unadmittedCount: students.length - admittedStudents,
        planCount: plans.length,
        effectiveTotal: effectiveTotal,
        admittedTotal: admissions.length,
        remainingTotal: effectiveTotal - admissions.length,
        completionRate: effectiveTotal ? admissions.length / effectiveTotal : 0,
        minScore: admissions.length ? Math.min.apply(null, admissions.map(function (a) { return a.score; })) : null,
        maxScore: admissions.length ? Math.max.apply(null, admissions.map(function (a) { return a.score; })) : null,
        distribution: distribution,
        batchStats: batchStats
      }
    };

    result.studentOutcomeList = students.map(function (st) { return studentOutcome[st.id]; });
    result.constraints = checkConstraints(dataset, result);
    result.violations = result.constraints.filter(function (c) { return !c.ok; }).map(function (c) { return c.name + '：' + c.detail; });

    return result;
  }

  /** 五条系统硬约束 */
  function checkConstraints(dataset, result) {
    var out = [];
    var students = dataset.students || [];
    var plans = dataset.plans || [];
    var prefs = dataset.preferences || [];
    var adm = result.admissions || [];
    var planState = result.planState || {};

    // ① 每人最多录取一次
    var seen = {};
    var dup = [];
    adm.forEach(function (a) {
      if (seen[a.studentId]) dup.push(a.studentId);
      seen[a.studentId] = true;
    });
    out.push({
      id: 'C1',
      name: '每名考生每次模拟最多录取一次',
      ok: dup.length === 0,
      detail: dup.length ? '重复录取：' + dup.join('、') : '通过，录取人数 ' + adm.length
    });

    // ② 录取人数不超过有效名额
    var over = [];
    plans.forEach(function (pl) {
      var st = planState[pl.id];
      if (!st) return;
      var effective = st.initial + st.transferredIn - st.transferredOut;
      if (st.admitted > effective) over.push(pl.id + '（' + st.admitted + '/' + effective + '）');
    });
    out.push({
      id: 'C2',
      name: '每条计划录取人数不超过有效名额',
      ok: over.length === 0,
      detail: over.length ? '超额计划：' + over.join('、') : '通过'
    });

    // ③ 每条录取对应有效志愿并满足资格与分数
    var invalid = [];
    var prefMap = {};
    prefs.forEach(function (pr) {
      prefMap[pr.studentId + '|' + pr.batch + '|' + pr.order + '|' + pr.planId] = true;
    });
    var studentMap = {};
    students.forEach(function (st) { studentMap[st.id] = st; });
    var planMap = {};
    plans.forEach(function (pl) { planMap[pl.id] = pl; });
    var qualMap = {};
    (dataset.qualifications || []).forEach(function (q) { qualMap[q.studentId + '|' + q.schoolId] = q; });
    var params = result.params;

    adm.forEach(function (a) {
      var st = studentMap[a.studentId];
      var plan = planMap[a.planId];
      if (!st || !plan) { invalid.push(a.studentId + ' 缺少考生或计划'); return; }
      if (!prefMap[a.studentId + '|' + a.batch + '|' + a.prefOrder + '|' + a.planId]) {
        invalid.push(a.studentId + ' 无对应有效志愿');
      }
      if (st.score < params.L) invalid.push(a.studentId + ' 低于最低控制线');
      if (st.score < Math.max(params.L, Number(plan.controlLine) || params.L)) {
        invalid.push(a.studentId + ' 低于计划控制线');
      }
      if (plan.batch === 1) {
        var q = qualMap[a.studentId + '|' + plan.schoolId];
        if (!q || !q.qualified) invalid.push(a.studentId + ' 缺少自主招生资格');
      }
      if (plan.batch === 2 && st.juniorId !== plan.quotaJuniorId) {
        invalid.push(a.studentId + ' 使用了非本初中名额');
      }
    });
    out.push({
      id: 'C3',
      name: '每条录取记录对应有效志愿且满足资格与分数',
      ok: invalid.length === 0,
      detail: invalid.length ? invalid.slice(0, 6).join('；') : '通过'
    });

    // ④ 初始名额 + 转入 - 转出 = 已录取 + 剩余
    var imbalance = [];
    plans.forEach(function (pl) {
      var st = planState[pl.id];
      if (!st) return;
      var effective = st.initial + st.transferredIn - st.transferredOut;
      if (effective !== st.admitted + st.remaining) {
        imbalance.push(pl.id);
      }
    });
    out.push({
      id: 'C4',
      name: '初始名额 + 转入 − 转出 = 已录取 + 剩余',
      ok: imbalance.length === 0,
      detail: imbalance.length ? '名额不守恒计划：' + imbalance.join('、') : '通过'
    });

    // ⑤ 汇总统计与明细一致
    var sumAdmitted = 0;
    var sumEffective = 0;
    Object.keys(planState).forEach(function (pid) {
      var st = planState[pid];
      sumAdmitted += st.admitted;
      sumEffective += st.initial + st.transferredIn - st.transferredOut;
    });
    var expectedUnadmitted = students.length - new Set(adm.map(function (a) { return a.studentId; })).size;
    var ok5 = sumAdmitted === adm.length &&
      sumEffective === result.stats.effectiveTotal &&
      expectedUnadmitted === result.stats.unadmittedCount;
    out.push({
      id: 'C5',
      name: '汇总统计与明细一致',
      ok: ok5,
      detail: ok5 ? '通过（明细 ' + adm.length + ' = 汇总 ' + sumAdmitted + '）' :
        '不一致：明细 ' + adm.length + ' / 汇总 ' + sumAdmitted + '，有效名额 ' + sumEffective + ' / ' + result.stats.effectiveTotal
    });

    return out;
  }

  var Engine = {
    run: run,
    tierOf: tierOf,
    tierCount: tierCount,
    tierLines: tierLines,
    checkConstraints: checkConstraints,
    datasetVersion: datasetVersion,
    normalizeParams: normalizeParams,
    BATCH_PREF_LIMIT: BATCH_PREF_LIMIT
  };

  global.Engine = Engine;
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
