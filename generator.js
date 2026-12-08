/* ============================================================
 * generator.js — 可复现虚构数据生成器（浏览器原型版）
 * 同一随机种子 → 完全相同的数据集（满足"保存随机种子或生成配置"）
 * 定位：课程早期的浏览器独立原型；正式版本见 src/main/java/com/gzadmission/service/DatasetGenerator.java
 * 浏览器：window.Generator  |  Node：module.exports
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Generator = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makePicker(rng) {
    return {
      int: (min, max) => min + Math.floor(rng() * (max - min + 1)),
      pick: arr => arr[Math.floor(rng() * arr.length)],
      chance: p => rng() < p,
      shuffle: arr => {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
        }
        return a;
      }
    };
  }

  const SURNAMES = ('李王张刘陈杨黄赵周吴徐孙马朱胡林何郭罗梁宋郑谢韩唐冯于董萧程曹袁邓许傅沈曾彭吕苏卢蒋蔡贾丁魏薛叶阎余潘杜戴夏钟汪田任姜范方石姚谭廖邹熊金陆郝孔白崔康毛邱秦江史顾侯邵孟龙万段雷钱汤尹黎易常武乔贺赖龚文').split('');
  const GIVEN = ['子涵','梓萱','宇轩','雨桐','浩然','一诺','思远','若曦','嘉豪','欣怡','俊杰','诗涵','泽宇','可馨','晨曦','博文','语嫣','天佑','芷若','睿哲','静怡','俊熙','梦瑶','子墨','嘉宁','昊天','雨欣','逸凡','思琪','明轩','晓彤','宇航','佳怡','一鸣','慧敏','子轩','雅雯','泽楷','清妍','立诚','沐阳','若彤','致远','佳琪','书瑶','昱衡','安琪','弘毅','雨泽','心蕊'];

  function genName(rng, p) {
    return p.pick(SURNAMES) + p.pick(GIVEN) + (p.chance(0.28) ? p.pick(GIVEN).slice(0, 1) : '');
  }

  function generate(opt) {
    const o = Object.assign({
      seed: 20261117, year: 2026, juniorCount: 6, seniorCount: 8,
      studentCount: 120, planPerSchool: 20,
      selfAdmission: true, quotaAllocation: true, label: null
    }, opt || {});

    const rng = mulberry32(Number(o.seed) || 1);
    const p = makePicker(rng);
    const year = Number(o.year) || 2026;
    const schools = [], students = [], plans = [], qualifications = [], preferences = [];
    const expected = {};

    // ---- 初中 ----
    const juniorCount = Math.max(1, Math.min(500, o.juniorCount | 0));
    for (let i = 1; i <= juniorCount; i++) {
      schools.push({
        school_id: 'J' + String(i).padStart(3, '0'),
        school_name: '第' + i + '初级中学',
        school_kind: 'junior', senior_type: null, zhaosheng_batch: null,
        has_self_admission: 0, has_quota_allocation: 0, total_plan: 0
      });
    }
    const juniorIds = schools.map(s => s.school_id);

    // ---- 高中：前一半示范（第三批），后一半非示范（第四批）----
    const seniorCount = Math.max(1, Math.min(150, o.seniorCount | 0));
    const seniors = [];
    for (let i = 1; i <= seniorCount; i++) {
      const isDemo = i <= Math.ceil(seniorCount * 0.5);
      const totalPlan = Math.max(1, (o.planPerSchool | 0) + p.int(-4, 6));
      const s = {
        school_id: 'H' + String(i).padStart(3, '0'),
        school_name: (isDemo ? '示范' : '第') + i + '中学',
        school_kind: 'senior',
        senior_type: isDemo ? 'demonstration' : 'non_demonstration',
        zhaosheng_batch: isDemo ? 3 : 4,
        has_self_admission: 0, has_quota_allocation: 0,
        total_plan: totalPlan
      };
      // 任务书简化：只有第三批高中设第一、第二批计划
      if (isDemo) {
        if (o.selfAdmission && p.chance(0.55)) s.has_self_admission = 1;
        if (o.quotaAllocation) s.has_quota_allocation = 1;
      }
      seniors.push(s);
      schools.push(s);
      expected[s.school_id] = Math.round(560 + (totalPlan / Math.max(1, o.planPerSchool)) * 30 + p.int(-25, 95));
    }

    // ---- 招生计划切分：自招 10% → 名额分配 50% → 统招 ----
    seniors.forEach(s => {
      const total = s.total_plan;
      let remain = total;
      const unifiedId = 'P-' + s.school_id + '-U';

      if (s.has_self_admission) {
        const q = Math.max(1, Math.round(total * 0.10));
        plans.push({
          plan_id: 'P-' + s.school_id + '-S', year, school_id: s.school_id,
          batch: 1, category: 'self_admission', initial_quota: q,
          control_line: 0, quota_junior_id: null, transfer_to_plan: unifiedId
        });
        remain -= q;
      }

      if (s.has_quota_allocation) {
        const totalQ = Math.max(1, Math.round(total * 0.50));
        const weights = juniorIds.map(() => 1 + rng());
        const wsum = weights.reduce((a, b) => a + b, 0);
        let allocated = 0;
        juniorIds.forEach((jid, idx) => {
          let q = idx === juniorIds.length - 1
            ? totalQ - allocated
            : Math.max(1, Math.round(totalQ * weights[idx] / wsum));
          if (q < 0) q = 0;
          allocated += q;
          plans.push({
            plan_id: 'P-' + s.school_id + '-Q-' + jid, year, school_id: s.school_id,
            batch: 2, category: 'quota_allocation', initial_quota: q,
            control_line: 0, quota_junior_id: jid, transfer_to_plan: unifiedId
          });
        });
        remain -= totalQ;
      }

      plans.push({
        plan_id: unifiedId, year, school_id: s.school_id,
        batch: s.zhaosheng_batch, category: 'unified', initial_quota: Math.max(0, remain),
        control_line: 0, quota_junior_id: null, transfer_to_plan: null
      });
    });

    // ---- 考生：正态近似分数；同分序号在同分内唯一 ----
    const studentCount = Math.max(1, Math.min(5000, o.studentCount | 0));
    for (let i = 1; i <= studentCount; i++) {
      const u1 = Math.max(1e-9, rng()), u2 = rng();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      let score = Math.round(625 + z * 80);
      score = Math.max(300, Math.min(850, score));
      students.push({
        student_id: 'S' + String(i).padStart(4, '0'),
        student_name: genName(rng, p),
        junior_school_id: p.pick(juniorIds),
        total_score: score,
        tie_break_no: 0
      });
    }
    const byScore = new Map();
    students.forEach(st => {
      if (!byScore.has(st.total_score)) byScore.set(st.total_score, []);
      byScore.get(st.total_score).push(st);
    });
    byScore.forEach(group => {
      p.shuffle(group).forEach((st, idx) => { st.tie_break_no = idx + 1; });
    });

    // ---- 自招资格：同一高中内考核排名唯一 ----
    seniors.filter(s => s.has_self_admission).forEach(s => {
      const plan = plans.find(pl => pl.plan_id === 'P-' + s.school_id + '-S');
      const pool = p.shuffle(students).filter(st => st.total_score >= 560)
        .slice(0, Math.max(plan.initial_quota * 3, 6));
      pool.forEach((st, idx) => {
        qualifications.push({
          qual_id: 'Q-' + s.school_id + '-' + st.student_id,
          year, student_id: st.student_id, school_id: s.school_id,
          qualified: 1, assessment_rank: idx + 1
        });
      });
    });

    // ---- 志愿生成 ----
    // 策略：20% 激进（冲高分校）、25% 保守（保底校）、55% 合理（按预期线匹配）
    function fitScore(pl, st) {
      return (expected[pl.school_id] - st.total_score) + (rng() - 0.5) * 100;
    }
    function pickPlans(st, batch, limit) {
      let cand = plans.filter(pl => pl.batch === batch);
      if (batch === 2) cand = cand.filter(pl => pl.quota_junior_id === st.junior_school_id);
      if (cand.length === 0) return [];
      const strategy = rng();
      const scored = cand.map(pl => ({ pl, d: fitScore(pl, st) }));
      if (strategy < 0.20) scored.sort((a, b) => b.d - a.d);
      else if (strategy < 0.45) scored.sort((a, b) => a.d - b.d);
      else scored.sort((a, b) => Math.abs(a.d) - Math.abs(b.d));
      return scored.slice(0, limit).map(x => x.pl);
    }

    students.forEach(st => {
      // 第一批：仅对有资格的高中填 1 个志愿
      const qualSchools = qualifications.filter(q => q.student_id === st.student_id && q.qualified)
        .map(q => q.school_id);
      qualSchools.slice(0, 1).forEach(sid => {
        const pl = plans.find(x => x.batch === 1 && x.school_id === sid);
        if (pl) preferences.push({
          pref_id: 'PF1-' + st.student_id, year, student_id: st.student_id,
          batch: 1, pref_order: 1, target_plan_id: pl.plan_id
        });
      });
      // 第二批：本初中名额分配计划，最多 3 个
      pickPlans(st, 2, 3).forEach((pl, idx) => preferences.push({
        pref_id: 'PF2-' + st.student_id + '-' + (idx + 1), year, student_id: st.student_id,
        batch: 2, pref_order: idx + 1, target_plan_id: pl.plan_id
      }));
      // 第三/四批：统招计划，最多 6 个（高分倾向第三批、中低分倾向第四批作保底；
      // 这不是投档规则，只是让生成的志愿分布更贴近真实）
      const ownBatch = st.total_score >= 640 ? 3 : 4;
      pickPlans(st, ownBatch, 6).forEach((pl, idx) => preferences.push({
        pref_id: 'PF' + ownBatch + '-' + st.student_id + '-' + (idx + 1),
        year, student_id: st.student_id, batch: ownBatch,
        pref_order: idx + 1, target_plan_id: pl.plan_id
      }));
      if (ownBatch === 3 && p.chance(0.5)) {
        const used = new Set(preferences.filter(x => x.student_id === st.student_id).map(x => x.target_plan_id));
        pickPlans(st, 4, 3).filter(pl => !used.has(pl.plan_id)).slice(0, 3).forEach((pl, idx) => {
          preferences.push({
            pref_id: 'PF4-' + st.student_id + '-' + (idx + 1), year, student_id: st.student_id,
            batch: 4, pref_order: idx + 1, target_plan_id: pl.plan_id
          });
        });
      }
    });

    return {
      meta: {
        version: 1, seed: Number(o.seed) || 1, generatedAt: new Date().toISOString(),
        year, label: o.label || ('虚构演示数据集 seed=' + o.seed)
      },
      schools, students, plans, qualifications, preferences
    };
  }

  return { generate, mulberry32, makePicker };
});
