/**
 * 可复现虚构数据生成器。
 * 同一 seed + 同一配置 => 完全相同的数据集（含编号、姓名、分数、志愿）。
 */
(function (global) {
  'use strict';

  var SURNAMES = ['陈', '李', '黄', '梁', '何', '吴', '周', '罗', '谢', '欧', '曾', '邓', '冯', '钟', '曹', '许', '林', '刘', '张', '王', '杨', '赵', '蔡', '谭', '潘', '卢', '叶', '苏', '廖', '温'];
  var GIVEN = ['晓明', '嘉怡', '子轩', '雨桐', '浩然', '思远', '芷若', '俊杰', '欣妍', '宇航', '梓萱', '博文', '可欣', '天朗', '嘉豪', '诗琪', '一诺', '泽楷', '若曦', '承宇', '雨欣', '浩铭', '慧敏', '志强', '雅雯', '启航', '睿哲', '依晨', '子涵', '铭轩'];

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pad(num, width) {
    var s = String(num);
    while (s.length < width) s = '0' + s;
    return s;
  }

  function pick(rng, list) {
    return list[Math.floor(rng() * list.length) % list.length];
  }

  function shuffle(rng, list) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function sample(rng, list, count) {
    return shuffle(rng, list).slice(0, Math.max(0, Math.min(count, list.length)));
  }

  /**
   * @param {Object} opts
   *  seed, year, juniorCount, seniorCount, studentCount, planEach,
   *  withSelf, withQuota, controlLine, firstTier, delta
   */
  function generate(opts) {
    opts = opts || {};
    var seed = Number(opts.seed) || 20261117;
    var year = Number(opts.year) || 2026;
    var juniorCount = Math.max(1, Number(opts.juniorCount) || 6);
    var seniorCount = Math.max(1, Number(opts.seniorCount) || 8);
    var studentCount = Math.max(1, Number(opts.studentCount) || 120);
    var planEach = Math.max(1, Number(opts.planEach) || 20);
    var withSelf = opts.withSelf !== false;
    var withQuota = opts.withQuota !== false;
    var controlLine = Number(opts.controlLine) || 492;
    var firstTier = Number(opts.firstTier) || (controlLine + 200);
    var delta = Number(opts.delta) || 40;
    var demoCount = Math.ceil(seniorCount * 0.7);
    // 学校参考难度：第三批从第一梯度线下方开始递减，第四批整体更低
    var strengthStep = Math.max(4, Math.round(delta / 6));
    var seniorCutoff = {};

    var rng = mulberry32(seed >>> 0);

    var dataset = {
      meta: {
        year: year,
        seed: seed,
        source: 'generated',
        createdAt: new Date().toISOString(),
        version: '',
        config: {
          juniorCount: juniorCount,
          seniorCount: seniorCount,
          studentCount: studentCount,
          planEach: planEach,
          withSelf: withSelf,
          withQuota: withQuota,
          controlLine: controlLine
        }
      },
      juniors: [],
      seniors: [],
      students: [],
      plans: [],
      qualifications: [],
      preferences: []
    };

    // ---------- 初中 ----------
    var juniorIds = [];
    for (var j = 0; j < juniorCount; j++) {
      var jid = 'J' + pad(j + 1, 3);
      juniorIds.push(jid);
      dataset.juniors.push({
        id: jid,
        name: '广州市第' + (j + 1) + '中学',
        kind: 'junior'
      });
    }

    // ---------- 高中 ----------
    var planSeq = 0;
    var seniorIds = [];
    for (var s = 0; s < seniorCount; s++) {
      var sid = 'H' + pad(s + 1, 3);
      seniorIds.push(sid);
      var demonstration = s < demoCount;
      var batch = demonstration ? 3 : 4;
      var hasSelf = demonstration && withSelf && rng() < 0.45;
      var hasQuota = demonstration && withQuota && rng() < 0.85;
      var totalPlan = planEach;

      // 学校越靠前越难考：第三批从 G₁ 下方递减，第四批整体低于第三批
      var cutoff;
      if (batch === 3) {
        cutoff = Math.max(controlLine + 20, firstTier - 40 - s * strengthStep);
      } else {
        cutoff = Math.max(controlLine + 5,
          controlLine + 50 - (s - demoCount) * Math.max(3, Math.round(strengthStep * 0.7)));
      }
      seniorCutoff[sid] = cutoff;

      dataset.seniors.push({
        id: sid,
        name: '广州市第' + (s + 1) + '高级中学',
        kind: 'senior',
        type: demonstration ? 'demonstration' : 'non_demonstration',
        batch: batch,
        hasSelfAdmission: hasSelf,
        hasQuotaAllocation: hasQuota,
        totalPlan: totalPlan
      });

      if (batch === 4) {
        planSeq++;
        dataset.plans.push(makePlan('P' + pad(planSeq, 4), year, sid, 4, 'unified', totalPlan, cutoff, null));
        continue;
      }

      var selfQuota = hasSelf ? Math.round(totalPlan * 0.1) : 0;
      var quotaQuota = hasQuota ? Math.round(totalPlan * 0.5) : 0;
      if (selfQuota + quotaQuota > totalPlan) {
        quotaQuota = Math.max(0, totalPlan - selfQuota);
      }
      var unified = totalPlan - selfQuota - quotaQuota;

      if (selfQuota > 0) {
        planSeq++;
        dataset.plans.push(makePlan('P' + pad(planSeq, 4), year, sid, 1, 'self_admission', selfQuota,
          Math.max(controlLine, cutoff - 40), null));
      }

      if (quotaQuota > 0) {
        var base = Math.floor(quotaQuota / juniorCount);
        var remainder = quotaQuota - base * juniorCount;
        for (var q = 0; q < juniorCount; q++) {
          var amount = base + (q < remainder ? 1 : 0);
          if (amount <= 0) continue;
          planSeq++;
          dataset.plans.push(makePlan('P' + pad(planSeq, 4), year, sid, 2, 'quota_allocation', amount, controlLine, juniorIds[q]));
        }
      }

      if (unified > 0) {
        planSeq++;
        dataset.plans.push(makePlan('P' + pad(planSeq, 4), year, sid, 3, 'unified', unified, cutoff, null));
      } else if (unified < 0) {
        // 理论上不会发生，防御性处理
        unified = 0;
      }
    }

    // ---------- 考生 ----------
    var usedNames = {};
    for (var i = 0; i < studentCount; i++) {
      var juniorId = juniorIds[Math.floor(rng() * juniorIds.length) % juniorIds.length];
      var juniorIndex = juniorIds.indexOf(juniorId);
      var base = 520 + (juniorIndex % 4) * 8;
      var score = Math.round(base + rng() * 225 - 45);
      if (score > 780) score = 780;
      if (score < 280) score = 280;

      var name = pick(rng, SURNAMES) + pick(rng, GIVEN);
      if (usedNames[name]) {
        usedNames[name]++;
        name = name + usedNames[name];
      } else {
        usedNames[name] = 1;
      }

      dataset.students.push({
        id: 'S' + pad(i + 1, 4),
        name: name,
        juniorId: juniorId,
        score: score,
        tieNo: 0
      });
    }

    // 同分序号：同一总分内唯一，从 1 开始
    var groups = {};
    dataset.students.forEach(function (st) {
      (groups[st.score] = groups[st.score] || []).push(st);
    });
    Object.keys(groups).forEach(function (score) {
      var arr = shuffle(rng, groups[score]);
      arr.forEach(function (st, idx) { st.tieNo = idx + 1; });
    });

    // ---------- 自主招生资格 ----------
    var qualSeq = 0;
    dataset.plans.filter(function (p) { return p.batch === 1; }).forEach(function (plan) {
      var need = Math.max(1, Math.ceil(plan.initialQuota * 2.5));
      var candidates = sample(rng, dataset.students.map(function (st) { return st.id; }), need);
      candidates.forEach(function (studentId, idx) {
        qualSeq++;
        dataset.qualifications.push({
          id: 'Q' + pad(qualSeq, 5),
          year: year,
          studentId: studentId,
          schoolId: plan.schoolId,
          qualified: true,
          rank: idx + 1
        });
      });
    });

    var qualByStudent = {};
    dataset.qualifications.forEach(function (q) {
      (qualByStudent[q.studentId] = qualByStudent[q.studentId] || []).push(q);
    });

    // ---------- 志愿 ----------
    var prefSeq = 0;
    var plansByBatch = { 1: [], 2: [], 3: [], 4: [] };
    dataset.plans.forEach(function (p) { plansByBatch[p.batch].push(p); });
    var quotaByJunior = {};
    plansByBatch[2].forEach(function (p) {
      (quotaByJunior[p.quotaJuniorId] = quotaByJunior[p.quotaJuniorId] || []).push(p);
    });

    function addPref(studentId, batch, order, planId) {
      prefSeq++;
      dataset.preferences.push({
        id: 'PF' + pad(prefSeq, 5),
        year: year,
        studentId: studentId,
        batch: batch,
        order: order,
        planId: planId
      });
    }

    function cutoffOf(plan) {
      return seniorCutoff[plan.schoolId] || 0;
    }

    function byCutoffDesc(a, b) {
      return cutoffOf(b) - cutoffOf(a);
    }

    /** 分层抽样：最强一档取 1 个，之后每档取 1–2 个，保证冲、稳、保都有覆盖。 */
    function stratified(rng, pool, count) {
      var sorted = pool.slice().sort(byCutoffDesc);
      if (sorted.length <= count) return sorted;
      var groups = [sorted.slice(0, 1)];
      for (var i = 1; i < sorted.length; i += 2) {
        groups.push(sorted.slice(i, i + 2));
      }
      var picked = [];
      for (var g = 0; g < groups.length && picked.length < count; g++) {
        var take = g === 0 ? 1 : 1 + Math.floor(rng() * 2);
        picked = picked.concat(shuffle(rng, groups[g]).slice(0, take));
      }
      for (var k = 0; k < sorted.length && picked.length < count; k++) {
        if (picked.indexOf(sorted[k]) < 0) picked.push(sorted[k]);
      }
      return picked.slice(0, count);
    }

    dataset.students.forEach(function (st) {
      // 第一批：仅获得资格者填报，且填自己获得资格的学校
      var quals = qualByStudent[st.id] || [];
      if (quals.length) {
        var q = quals[Math.floor(rng() * quals.length) % quals.length];
        var selfPlan = dataset.plans.filter(function (p) {
          return p.batch === 1 && p.schoolId === q.schoolId;
        })[0];
        if (selfPlan) addPref(st.id, 1, 1, selfPlan.id);
      }

      // 第二批：本初中的名额分配计划，按学校难度从高到低填
      var juniorQuotaPlans = quotaByJunior[st.juniorId] || [];
      if (juniorQuotaPlans.length) {
        var quotaPicks = stratified(rng, juniorQuotaPlans, 1 + Math.floor(rng() * 3));
        quotaPicks.sort(byCutoffDesc);
        quotaPicks.forEach(function (p, idx) { addPref(st.id, 2, idx + 1, p.id); });
      }

      // 第三批、第四批：只填分数够得着的学校，再按难度从高到低排列
      [3, 4].forEach(function (batch) {
        var pools = plansByBatch[batch];
        if (!pools.length) return;
        var reachable = pools.filter(function (p) {
          return cutoffOf(p) <= st.score + 40;
        });
        if (!reachable.length) {
          // 分数够不着本批次任何学校时，最多保留一个“冲一冲”的最低门槛学校
          var lowest = pools.slice().sort(byCutoffDesc)[pools.length - 1];
          if (lowest && cutoffOf(lowest) <= st.score + 100) {
            reachable = [lowest];
          }
        }
        if (!reachable.length) return;
        var count = 1 + Math.floor(rng() * Math.min(6, reachable.length));
        if (reachable.length >= 2 && count < 2) count = 2;
        var picks = stratified(rng, reachable, count);
        // 关键约束：第一志愿学校最难，之后志愿的学校分数依次降低
        picks.sort(byCutoffDesc);
        picks.forEach(function (p, idx) { addPref(st.id, batch, idx + 1, p.id); });
      });
    });

    return dataset;
  }

  function makePlan(id, year, schoolId, batch, category, quota, controlLine, quotaJuniorId) {
    return {
      id: id,
      year: year,
      schoolId: schoolId,
      batch: batch,
      category: category,
      initialQuota: quota,
      controlLine: controlLine,
      quotaJuniorId: quotaJuniorId || null
    };
  }

  var Generator = {
    generate: generate,
    mulberry32: mulberry32
  };

  global.Generator = Generator;
  if (typeof module !== 'undefined' && module.exports) module.exports = Generator;
})(typeof window !== 'undefined' ? window : globalThis);
