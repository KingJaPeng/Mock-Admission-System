/**
 * 数据层：后端 REST API 客户端、数据类型索引、本地预校验与快照哈希。
 * 服务端 MySQL 是唯一数据源；本文件只保留一份内存缓存用于同步渲染。
 */
(function (global) {
  'use strict';

  var cache = null;
  var editToken = null;
  var BATCH_MAX_PREF = { 1: 1, 2: 3, 3: 6, 4: 6 };
  var CATEGORY_BY_BATCH = { 1: 'self_admission', 2: 'quota_allocation', 3: 'unified', 4: 'unified' };

  function handleResponse(res) {
    return res.text().then(function (text) {
      var data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (e) { data = text; }
      }
      if (!res.ok) {
        var message = data && data.message ? data.message : ('HTTP ' + res.status);
        var error = new Error(message);
        error.status = res.status;
        throw error;
      }
      return data;
    });
  }

  function request(method, url, body) {
    var options = { method: method, headers: {} };
    if (editToken) options.headers['X-Edit-Token'] = editToken;
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return fetch(url, options).then(handleResponse);
  }

  function loginEdit(name, password) {
    return request('POST', '/api/auth/edit', { name: name, password: password }).then(function (data) {
      editToken = data.token;
      return data;
    });
  }

  function setEditToken(token) {
    editToken = token || null;
  }

  function clearEditToken() {
    editToken = null;
  }

  function importExcel(file) {
    var form = new FormData();
    form.append('file', file);
    var headers = {};
    if (editToken) headers['X-Edit-Token'] = editToken;
    return fetch('/api/dataset/import.xlsx', { method: 'POST', headers: headers, body: form })
      .then(handleResponse);
  }

  function getDataset() {
    return request('GET', '/api/dataset').then(function (ds) {
      cache = ds;
      return ds;
    });
  }

  function saveDataset(dataset) {
    return request('PUT', '/api/dataset', dataset).then(function (saved) {
      cache = saved;
      return saved;
    });
  }

  function getRuns() { return request('GET', '/api/runs'); }
  function getRun(runId) { return request('GET', '/api/runs/' + encodeURIComponent(runId)); }
  function getRunStatus(runId) { return request('GET', '/api/runs/' + encodeURIComponent(runId) + '/status'); }
  function getRunResult(runId) { return request('GET', '/api/runs/' + encodeURIComponent(runId) + '/result'); }
  /** 服务端生成大规模数据集，返回摘要（随后重新 GET /api/dataset）。 */
  function generate(opts) { return request('POST', '/api/dataset/generate', opts || {}); }
  function run(params, maxBatch, onProgress) {
    return request('POST', '/api/runs', { params: params, maxBatch: maxBatch }).then(function (start) {
      var runId = start.runId;
      var deadline = Date.now() + 30 * 60 * 1000;
      function wait() {
        return getRunStatus(runId).then(function (status) {
          if (onProgress) onProgress(status, runId);
          if (status.status === 'finished') {
            return getRunResult(runId);
          }
          if (status.status === 'failed') {
            throw new Error('后台投档失败，请查看服务端日志');
          }
          if (Date.now() > deadline) {
            throw new Error('投档超时（30 分钟）');
          }
          return new Promise(function (resolve) { setTimeout(resolve, 800); }).then(wait);
        });
      }
      return wait();
    });
  }
  function preview(dataset, params, maxBatch) {
    return request('POST', '/api/runs/preview', { dataset: dataset, params: params, maxBatch: maxBatch });
  }
  function getTests() { return request('GET', '/api/tests'); }
  function getFixture() { return request('GET', '/api/tests/fixture'); }
  function getHealth() { return request('GET', '/api/health'); }
  function validateRemote(dataset) { return request('POST', '/api/dataset/validate', dataset || cache); }

  function load() { return cache; }
  function setCache(dataset) { cache = dataset; return dataset; }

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
    if (dataset.meta && dataset.meta.version) return dataset.meta.version;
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

  /** 结构校验：与后端 ValidationService 规则一致，用于即时提示；服务端仍会再次校验。 */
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
      if (p.controlLine === null || p.controlLine === undefined) errors.push('计划 ' + p.id + ' 缺少控制线');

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

    var prefSlot = {};
    var prefPlan = {};
    var pIndex = planIndex(dataset);
    prefs.forEach(function (p) {
      if (!seenStudent[p.studentId]) errors.push('志愿引用不存在考生：' + p.studentId);
      var plan = pIndex[p.planId];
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

    if (dataset.meta && dataset.meta.year) {
      var years = {};
      plans.forEach(function (p) { years[p.year] = true; });
      if (!years[dataset.meta.year]) warnings.push('数据集年度 ' + dataset.meta.year + ' 下没有招生计划');
    }

    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  global.DB = {
    load: load,
    setCache: setCache,
    save: saveDataset,
    getDataset: getDataset,
    getRuns: getRuns,
    getRun: getRun,
    getRunStatus: getRunStatus,
    getRunResult: getRunResult,
    generate: generate,
    run: run,
    preview: preview,
    getTests: getTests,
    getFixture: getFixture,
    getHealth: getHealth,
    validateRemote: validateRemote,
    loginEdit: loginEdit,
    setEditToken: setEditToken,
    clearEditToken: clearEditToken,
    importExcel: importExcel,
    validate: validate,
    dataVersion: dataVersion,
    schoolIndex: schoolIndex,
    planIndex: planIndex
  };
})(typeof window !== 'undefined' ? window : globalThis);
