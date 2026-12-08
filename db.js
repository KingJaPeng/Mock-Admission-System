/* ============================================================
 * db.js — 数据层：内存数据集、localStorage 持久化、导入导出、校验
 * 定位：课程早期的浏览器独立原型；正式版本见 src/main/resources/static/js/db.js
 * 浏览器：window.DB  |  Node：module.exports
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DB = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const STORAGE_KEY = 'admission_sim_dataset_v1';
  const RUNS_KEY = 'admission_sim_runs_v1';

  function emptyDataset() {
    return {
      meta: { version: 0, seed: null, generatedAt: null, year: 2026, label: '空数据集' },
      schools: [], students: [], plans: [], qualifications: [], preferences: []
    };
  }

  let current = null;

  function get() {
    if (!current) current = load() || emptyDataset();
    return current;
  }

  function set(ds) {
    current = normalize(ds);
    persist();
    return current;
  }

  function normalize(ds) {
    const d = ds || {};
    return {
      meta: Object.assign({ version: 0, seed: null, generatedAt: null, year: 2026, label: '导入数据集' }, d.meta || {}),
      schools: d.schools || [],
      students: d.students || [],
      plans: d.plans || [],
      qualifications: d.qualifications || [],
      preferences: d.preferences || []
    };
  }

  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(current)); } catch (e) { /* 隐私模式下忽略 */ }
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normalize(JSON.parse(raw)) : null;
    } catch (e) { return null; }
  }

  function clear() { current = emptyDataset(); persist(); }

  function exportJSON() { return JSON.stringify(get(), null, 2); }

  function importJSON(text) {
    const ds = JSON.parse(text);
    if (!ds || !Array.isArray(ds.students) || !Array.isArray(ds.plans)) {
      throw new Error('JSON 结构不合法：缺少 students 或 plans 数组');
    }
    return set(ds);
  }

  // 数据版本标识：对关键字段做简易字符串哈希，保证同一快照结果一致
  function snapshotHash(ds) {
    const d = ds || get();
    const core = [
      JSON.stringify(d.students.map(s => [s.student_id, s.total_score, s.tie_break_no, s.junior_school_id])),
      JSON.stringify(d.plans.map(p => [p.plan_id, p.initial_quota, p.control_line, p.transfer_to_plan])),
      JSON.stringify(d.qualifications.map(q => [q.student_id, q.school_id, q.qualified, q.assessment_rank])),
      JSON.stringify(d.preferences.map(p => [p.student_id, p.batch, p.pref_order, p.target_plan_id]))
    ].join('|');
    let h = 5381;
    for (let i = 0; i < core.length; i++) h = ((h << 5) + h + core.charCodeAt(i)) >>> 0;
    return 'v' + h.toString(16).padStart(8, '0');
  }

  // ---- 运行历史 ----
  function getRuns() {
    try { return JSON.parse(localStorage.getItem(RUNS_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveRun(run) {
    const runs = getRuns();
    runs.unshift(run);
    try { localStorage.setItem(RUNS_KEY, JSON.stringify(runs.slice(0, 30))); } catch (e) {}
    return run;
  }
  function getRun(runId) { return getRuns().find(r => r.run_id === runId) || null; }

  // ---- 数据校验：异常输入应提示或拒绝 ----
  function validate(ds) {
    const d = ds || get();
    const issues = [];
    const add = (level, code, msg) => issues.push({ level, code, message: msg });

    const schoolIds = new Set();
    d.schools.forEach(s => {
      if (schoolIds.has(s.school_id)) add('error', 'DUP_SCHOOL', `学校编号重复：${s.school_id}`);
      schoolIds.add(s.school_id);
    });

    const studentIds = new Set();
    const scoreTie = new Map();
    d.students.forEach(s => {
      if (studentIds.has(s.student_id)) add('error', 'DUP_STUDENT', `考生编号重复：${s.student_id}`);
      studentIds.add(s.student_id);
      if (!Number.isInteger(s.total_score) || s.total_score < 0 || s.total_score > 900)
        add('error', 'BAD_SCORE', `非法分数：${s.student_id} = ${s.total_score}`);
      if (!schoolIds.has(s.junior_school_id))
        add('error', 'BAD_JUNIOR', `${s.student_id} 所属初中不存在：${s.junior_school_id}`);
      const key = s.total_score + '#' + s.tie_break_no;
      if (scoreTie.has(key)) add('error', 'DUP_TIE', `同分序号重复：${key}（${scoreTie.get(key)} 与 ${s.student_id}）`);
      scoreTie.set(key, s.student_id);
    });

    const planIds = new Set();
    d.plans.forEach(p => {
      if (planIds.has(p.plan_id)) add('error', 'DUP_PLAN', `计划编号重复：${p.plan_id}`);
      planIds.add(p.plan_id);
      if (!schoolIds.has(p.school_id)) add('error', 'BAD_PLAN_SCHOOL', `计划 ${p.plan_id} 高中不存在`);
      if (p.quota_junior_id && !schoolIds.has(p.quota_junior_id))
        add('error', 'BAD_PLAN_JUNIOR', `计划 ${p.plan_id} 名额初中不存在`);
    });
    d.plans.forEach(p => {
      if (p.transfer_to_plan && !planIds.has(p.transfer_to_plan))
        add('warn', 'BAD_TRANSFER_TARGET', `计划 ${p.plan_id} 结转目标不存在：${p.transfer_to_plan}`);
    });

    const prefKeys = new Set();
    const prefPlanKeys = new Set();
    d.preferences.forEach(p => {
      if (!studentIds.has(p.student_id)) add('error', 'BAD_PREF_STUDENT', `志愿 ${p.pref_id} 考生不存在`);
      if (!planIds.has(p.target_plan_id)) add('error', 'BAD_PREF_PLAN', `志愿 ${p.pref_id} 目标计划不存在`);
      const k = p.student_id + '#' + p.batch + '#' + p.pref_order;
      if (prefKeys.has(k)) add('error', 'DUP_PREF_ORDER', `重复志愿序号：${k}`);
      prefKeys.add(k);
      const k2 = p.student_id + '#' + p.target_plan_id;
      if (prefPlanKeys.has(k2)) add('error', 'DUP_PREF_PLAN', `重复填报同一计划：${k2}`);
      prefPlanKeys.add(k2);
    });

    const qualKeys = new Set();
    const rankKeys = new Set();
    d.qualifications.forEach(q => {
      const k = q.year + '#' + q.student_id + '#' + q.school_id;
      if (qualKeys.has(k)) add('error', 'DUP_QUAL', `重复自招资格：${k}`);
      qualKeys.add(k);
      if (q.qualified && q.assessment_rank != null) {
        const rk = q.year + '#' + q.school_id + '#' + q.assessment_rank;
        if (rankKeys.has(rk)) add('error', 'DUP_RANK', `同校考核排名重复：${rk}`);
        rankKeys.add(rk);
      }
    });

    return { ok: !issues.some(i => i.level === 'error'), issues };
  }

  return {
    emptyDataset, get, set, load, clear, exportJSON, importJSON,
    snapshotHash, validate, getRuns, saveRun, getRun, STORAGE_KEY
  };
});
