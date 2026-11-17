/**
 * 数据层：数据集结构、localStorage 持久化、导入导出、校验与快照哈希。
 * 与 schema.sql 中的 7 张核心表字段一一对应。
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'gz-admission-sim/dataset/v1';
  var RUNS_KEY = 'gz-admission-sim/runs/v1';
  var MAX_HISTORY = 12;

  var memory = null;

  function hasStorage() {
    try {
      return typeof localStorage !== 'undefined' && localStorage !== null;
    } catch (e) {
      return false;
    }
  }

  function newDataset(year) {
    return {
      meta: {
        year: year || 2026,
        seed: null,
        source: 'empty',
        createdAt: new Date().toISOString(),
        version: ''
      },
      juniors: [],
      seniors: [],
      students: [],
      plans: [],
      qualifications: [],
      preferences: []
    };
  }

  function load() {
    if (memory) return memory;
    if (!hasStorage()) return null;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      memory = JSON.parse(raw);
      return memory;
    } catch (e) {
      return null;
    }
  }

  function save(dataset) {
    memory = dataset;
    if (!dataset) return;
    dataset.meta = dataset.meta || {};
    dataset.meta.version = dataVersion(dataset);
    dataset.meta.savedAt = new Date().toISOString();
    if (hasStorage()) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(dataset));
      } catch (e) {
        // 配额超限时保持内存态，不阻断使用
        if (typeof console !== 'undefined') console.warn('数据保存失败', e);
      }
    }
  }

  function clear() {
    memory = null;
    if (hasStorage()) {
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    }
  }

  function set(dataset) {
    save(dataset);
    return dataset;
  }

  /** FNV-1a 32 位哈希，用于数据版本标识 */
  function hash(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return ('00000000' + (h >>> 0).toString(16)).slice(-8);
  }

  function sortedJson(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(sortedJson).join(',') + ']';
    var keys = Object.keys(value).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + sortedJson(value[k]); }).join(',') + '}';
  }

  /** 数据快照版本：只覆盖参与投档的核心表，字段顺序稳定 */
  function dataVersion(dataset) {
    if (!dataset) return '';
    var core = {
      year: dataset.meta ? dataset.meta.year : null,
      juniors: (dataset.juniors || []).map(function (j) { return [j.id, j.name]; }).sort(),
      seniors: (dataset.seniors || []).map(function (s) {
        return [s.id, s.name, s.type, s.batch, !!s.hasSelfAdmission, !!s.hasQuotaAllocation, s.totalPlan];
      }).sort(),
      students: (dataset.students || []).map(function (s) {
        return [s.id, s.name, s.juniorId, s.score, s.tieNo];
      }).sort(),
      plans: (dataset.plans || []).map(function (p) {
        return [p.id, p.year, p.schoolId, p.batch, p.category, p.initialQuota, p.controlLine, p.quotaJuniorId || null];
      }).sort(),
      qualifications: (dataset.qualifications || []).map(function (q) {
        return [q.id, q.year, q.studentId, q.schoolId, q.qualified ? 1 : 0, q.rank];
      }).sort(),
      preferences: (dataset.preferences || []).map(function (p) {
        return [p.id, p.year, p.studentId, p.batch, p.order, p.planId];
      }).sort()
    };
    return hash(sortedJson(core));
  }

  function schoolIndex(dataset) {
    var map = {};
    (dataset.juniors || []).forEach(function (j) { map[j.id] = { id: j.id, name: j.name, kind: 'junior' }; });
    (dataset.seniors || []).forEach(function (s) { map[s.id] = { id: s.id, name: s.name, kind: 'senior' }; });
    return map;
  }

  function planIndex(dataset) {
    var map = {};
    (dataset.plans || []).forEach(function (p) { map[p.id] = p; });
    return map;
  }

  function studentIndex(dataset) {
    var map = {};
    (dataset.students || []).forEach(function (s) { map[s.id] = s; });
    return map;
  }

  var BATCH_MAX_PREF = { 1: 1, 2: 3, 3: 6, 4: 6 };
  var CATEGORY_BY_BATCH = { 1: 'self_admission', 2: 'quota_allocation', 3: 'unified', 4: 'unified' };

  /** 结构校验：任何一条错误都会阻止投档运行 */
  function validate(dataset) {
    var errors = [];
    var warnings = [];
    if (!dataset) {
      return { ok: false, errors: ['尚未载入数据集'], warnings: [] };
    }
    var juniors = dataset.juniors || [];
    var seniors = dataset.seniors || [];
    var students = dataset.students || [];
    var plans = dataset.plans || [];
    var quals = dataset.qualifications || [];
    var prefs = dataset.preferences || [];

    if (!students.length) errors.push('数据集没有考生');
    if (!plans.length) errors.push('数据集没有招生计划');

    var schools = schoolIndex(dataset);

    // 学校
    var seenSchool = {};
    juniors.concat(seniors).forEach(function (s) {
      if (!s.id) errors.push('存在缺少编号的学校');
      else if (seenSchool[s.id]) errors.push('学校编号重复：' + s.id);
      seenSchool[s.id] = true;
      if (!s.name) errors.push('学校 ' + s.id + ' 缺少名称');
    });
    seniors.forEach(function (s) {
      if (s.batch !== 3 && s.batch !== 4) errors.push('高中 ' + s.id + ' 的统招批次必须为 3 或 4');
      if (s.batch === 4 && (s.hasSelfAdmission || s.hasQuotaAllocation)) {
        errors.push('第四批高中 ' + s.id + ' 不应设置自招或名额分配');
      }
    });

    // 考生
    var seenStudent = {};
    var seenTie = {};
    students.forEach(function (s) {
      if (!s.id) errors.push('存在缺少编号的考生');
      else if (seenStudent[s.id]) errors.push('考生编号重复：' + s.id);
      seenStudent[s.id] = true;
      var score = Number(s.score);
      if (!isFinite(score) || score < 0 || score > 900) {
        errors.push('考生 ' + s.id + ' 总分非法：' + s.score);
      }
      var tie = Number(s.tieNo);
      if (!isFinite(tie) || tie < 1 || Math.floor(tie) !== tie) {
        errors.push('考生 ' + s.id + ' 同分序号非法：' + s.tieNo);
      }
      var tieKey = score + '|' + tie;
      if (seenTie[tieKey]) errors.push('同分序号重复：总分 ' + score + ' 下序号 ' + tie + '（' + seenTie[tieKey] + ' 与 ' + s.id + '）');
      else seenTie[tieKey] = s.id;
      if (!schools[s.juniorId] || schools[s.juniorId].kind !== 'junior') {
        errors.push('考生 ' + s.id + ' 所属初中不存在：' + s.juniorId);
      }
    });

    // 招生计划
    var seenPlan = {};
    var planKey = {};
    plans.forEach(function (p) {
      if (!p.id) errors.push('存在缺少编号的招生计划');
      else if (seenPlan[p.id]) errors.push('招生计划编号重复：' + p.id);
      seenPlan[p.id] = true;

      var school = schools[p.schoolId];
      if (!school || school.kind !== 'senior') errors.push('计划 ' + p.id + ' 的高中不存在：' + p.schoolId);

      var expected = CATEGORY_BY_BATCH[p.batch];
      if (!expected) errors.push('计划 ' + p.id + ' 批次非法：' + p.batch);
      else if (p.category !== expected) errors.push('计划 ' + p.id + ' 类别与批次不匹配（批次 ' + p.batch + ' 应为 ' + expected + '）');

      if (!(Number(p.initialQuota) >= 0)) errors.push('计划 ' + p.id + ' 初始名额非法：' + p.initialQuota);

      if (p.category === 'quota_allocation') {
        if (!p.quotaJuniorId) errors.push('名额分配计划 ' + p.id + ' 缺少生源初中');
        else if (!schools[p.quotaJuniorId] || schools[p.quotaJuniorId].kind !== 'junior') {
          errors.push('名额分配计划 ' + p.id + ' 生源初中不存在：' + p.quotaJuniorId);
        }
      } else if (p.quotaJuniorId) {
        errors.push('非名额分配计划 ' + p.id + ' 不应绑定初中');
      }

      var key = [p.year, p.schoolId, p.batch, p.quotaJuniorId || ''].join('|');
      if (planKey[key]) errors.push('同一高中同批次计划重复：' + p.schoolId + ' 批次 ' + p.batch);
      planKey[key] = true;
    });

    // 自主招生资格
    var seenRank = {};
    var seenQual = {};
    quals.forEach(function (q) {
      if (!seenStudent[q.studentId]) errors.push('自招资格引用不存在考生：' + q.studentId);
      if (!schools[q.schoolId] || schools[q.schoolId].kind !== 'senior') {
        errors.push('自招资格引用不存在高中：' + q.schoolId);
      }
      var qk = [q.year, q.studentId, q.schoolId].join('|');
      if (seenQual[qk]) errors.push('自招资格重复：' + q.studentId + ' @ ' + q.schoolId);
      seenQual[qk] = true;
      if (q.qualified) {
        var rk = [q.year, q.schoolId, q.rank].join('|');
        if (q.rank === null || q.rank === undefined || !isFinite(Number(q.rank))) {
          errors.push('自招资格 ' + q.studentId + ' 缺少考核排名');
        } else if (seenRank[rk]) {
          errors.push('自招考核排名重复：' + q.schoolId + ' 内排名 ' + q.rank);
        }
        seenRank[rk] = true;
      }
    });

    // 志愿
    var prefSlot = {};
    var prefPlan = {};
    prefs.forEach(function (p) {
      if (!seenStudent[p.studentId]) errors.push('志愿引用不存在考生：' + p.studentId);
      var plan = planIndex(dataset)[p.planId];
      if (!plan) {
        errors.push('志愿引用不存在计划：' + p.planId);
        return;
      }
      if (plan.batch !== p.batch) errors.push('志愿批次与计划批次不一致：' + p.studentId + ' 计划 ' + p.planId);
      var limit = BATCH_MAX_PREF[p.batch];
      if (!limit) errors.push('志愿批次非法：' + p.batch);
      else if (!(p.order >= 1 && p.order <= limit)) {
        errors.push('志愿序号越界：' + p.studentId + ' 批次 ' + p.batch + ' 第 ' + p.order + ' 志愿（上限 ' + limit + '）');
      }
      var slotKey = [p.year, p.studentId, p.batch, p.order].join('|');
      if (prefSlot[slotKey]) errors.push('同批次同序号重复：' + p.studentId + ' 批次 ' + p.batch + ' 第 ' + p.order + ' 志愿');
      prefSlot[slotKey] = true;
      var sameKey = [p.year, p.studentId, p.planId].join('|');
      if (prefPlan[sameKey]) errors.push('同一考生重复填报同一计划：' + p.studentId + ' -> ' + p.planId);
      prefPlan[sameKey] = true;
    });

    // 提醒：计划控制线低于全市控制线需在运行前修正
    if (dataset.meta && dataset.meta.year) {
      var years = {};
      plans.forEach(function (p) { years[p.year] = true; });
      if (!years[dataset.meta.year]) warnings.push('数据集年度 ' + dataset.meta.year + ' 下没有招生计划');
    }

    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  function readRuns() {
    if (!hasStorage()) return [];
    try {
      var raw = localStorage.getItem(RUNS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function addRun(record) {
    var runs = readRuns();
    runs.unshift(record);
    if (runs.length > MAX_HISTORY) runs = runs.slice(0, MAX_HISTORY);
    if (hasStorage()) {
      try { localStorage.setItem(RUNS_KEY, JSON.stringify(runs)); } catch (e) { /* ignore */ }
    }
    return runs;
  }

  function clearRuns() {
    if (hasStorage()) {
      try { localStorage.removeItem(RUNS_KEY); } catch (e) { /* ignore */ }
    }
  }

  function exportJson(dataset) {
    return JSON.stringify(dataset, null, 2);
  }

  function importJson(text) {
    var data = JSON.parse(text);
    if (!data || typeof data !== 'object') throw new Error('JSON 结构不正确');
    ['juniors', 'seniors', 'students', 'plans', 'qualifications', 'preferences'].forEach(function (k) {
      if (!Array.isArray(data[k])) data[k] = [];
    });
    if (!data.meta) data.meta = { year: 2026 };
    return data;
  }

  var DB = {
    STORAGE_KEY: STORAGE_KEY,
    BATCH_MAX_PREF: BATCH_MAX_PREF,
    CATEGORY_BY_BATCH: CATEGORY_BY_BATCH,
    newDataset: newDataset,
    load: load,
    save: save,
    set: set,
    clear: clear,
    hash: hash,
    dataVersion: dataVersion,
    validate: validate,
    schoolIndex: schoolIndex,
    planIndex: planIndex,
    studentIndex: studentIndex,
    readRuns: readRuns,
    addRun: addRun,
    clearRuns: clearRuns,
    exportJson: exportJson,
    importJson: importJson
  };

  global.DB = DB;
  if (typeof module !== 'undefined' && module.exports) module.exports = DB;
})(typeof window !== 'undefined' ? window : globalThis);
