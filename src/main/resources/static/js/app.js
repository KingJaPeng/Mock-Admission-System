/**
 * 前端交互层：标签页、数据管理、投档执行、查询统计、滑档案例、预测试。
 */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  var App = {
    dataset: null,
    result: null,
    batchProgress: 0,
    sub: 'school',
    sessionResults: [],
    statsRunId: null,
    editToken: null,
    editName: ''
  };

  function params() {
    return {
      year: Number($('paramYear').value) || 2026,
      L: Number($('paramL').value),
      G1: Number($('paramG1').value),
      delta: Number($('paramDelta').value)
    };
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pct(value) {
    return (value * 100).toFixed(1) + '%';
  }

  function numberOr(value, fallback) {
    return value === null || value === undefined ? fallback : value;
  }

  var toastTimer = null;
  function toast(message, type) {
    var el = $('toast');
    el.textContent = message;
    el.className = 'toast' + (type ? ' ' + type : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }

  // ---------------- 编辑授权 ----------------
  var authPromise = null;
  var authResolve = null;
  var authReject = null;

  function updateEditAuthState() {
    var el = $('editAuthState');
    var btn = $('btnEditAuth');
    if (!el) return;
    if (App.editToken) {
      el.textContent = '编辑已授权：' + App.editName;
      el.className = 'auth-state ok';
      if (btn) btn.textContent = '重新授权';
    } else {
      el.textContent = '未授权编辑';
      el.className = 'auth-state';
      if (btn) btn.textContent = '编辑授权';
    }
  }

  function clearEditAuth() {
    App.editToken = null;
    App.editName = '';
    DB.clearEditToken();
    updateEditAuthState();
  }

  function resetAuthPromise() {
    authPromise = null;
    authResolve = null;
    authReject = null;
  }

  function ensureEditAuth() {
    if (App.editToken) return Promise.resolve();
    if (authPromise) return authPromise;
    $('editAuthError').textContent = '';
    $('editAuthPassword').value = '';
    $('editAuthMask').hidden = false;
    authPromise = new Promise(function (resolve, reject) {
      authResolve = resolve;
      authReject = reject;
    });
    setTimeout(function () { $('editAuthName').focus(); }, 0);
    return authPromise;
  }

  function closeEditAuth() {
    $('editAuthMask').hidden = true;
  }

  function resolveEditAuth() {
    var resolve = authResolve;
    resetAuthPromise();
    closeEditAuth();
    if (resolve) resolve();
  }

  function rejectEditAuth() {
    var reject = authReject;
    resetAuthPromise();
    closeEditAuth();
    if (reject) reject(new Error('cancel'));
  }

  function submitEditAuth() {
    var name = $('editAuthName').value.trim();
    var password = $('editAuthPassword').value;
    var error = $('editAuthError');
    if (!name) {
      error.textContent = '请输入姓名';
      $('editAuthName').focus();
      return;
    }
    var btn = $('btnEditAuthSubmit');
    btn.disabled = true;
    error.textContent = '';
    DB.loginEdit(name, password).then(function (data) {
      App.editToken = data.token;
      App.editName = data.name;
      DB.setEditToken(data.token);
      updateEditAuthState();
      toast('编辑已授权：' + data.name, 'ok');
      resolveEditAuth();
    }).catch(function (e) {
      error.textContent = e.message || '授权失败';
      $('editAuthPassword').select();
    }).then(function () {
      btn.disabled = false;
    });
  }

  function withEditAuth(action) {
    ensureEditAuth().then(action).catch(function (e) {
      if (e && e.message !== 'cancel') toast(e.message || '操作失败', 'err');
    });
  }

  // ---------------- 标签页 ----------------
  function switchTab(name) {
    var tabs = document.querySelectorAll('.nav-item');
    var panels = document.querySelectorAll('.tab-panel');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === name);
    }
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.toggle('active', panels[j].id === 'panel-' + name);
    }
    if (name === 'stats') renderStats();
    if (name === 'history') renderHistory();
    if (name === 'query') renderQuery();
  }

  // ---------------- 数据集 ----------------
  function currentDataset() {
    if (!App.dataset) App.dataset = DB.load();
    return App.dataset;
  }

  function applyDataset(dataset, message, opts) {
    App.dataset = dataset;
    App.result = null;
    App.batchProgress = 0;
    DB.setCache(dataset);
    refreshDatasetViews();
    if (opts && opts.skipSave) {
      if (message) toast(message, 'ok');
      return;
    }
    DB.save(dataset).then(function (saved) {
      App.dataset = saved;
      DB.setCache(saved);
      refreshDatasetViews();
      if (message) toast(message, 'ok');
    }).catch(function (e) {
      if (e.status === 401) {
        clearEditAuth();
        toast('编辑授权已过期，请重新输入姓名和数据库密码', 'err');
      } else {
        toast('保存失败：' + e.message, 'err');
      }
      DB.getDataset().then(function (ds) {
        App.dataset = ds;
        DB.setCache(ds);
        refreshDatasetViews();
      }).catch(function () { /* 保持当前内存态 */ });
    });
  }

  function refreshDatasetViews() {
    var ds = currentDataset();
    var counts = { school: 0, student: 0, plan: 0, qual: 0, pref: 0 };
    if (ds) {
      counts.school = (ds.juniors || []).length + (ds.seniors || []).length;
      counts.student = (ds.students || []).length;
      counts.plan = (ds.plans || []).length;
      counts.qual = (ds.qualifications || []).length;
      counts.pref = (ds.preferences || []).length;
    }
    $('cntSchool').textContent = counts.school;
    $('cntStudent').textContent = counts.student;
    $('cntPlan').textContent = counts.plan;
    $('cntQual').textContent = counts.qual;
    $('cntPref').textContent = counts.pref;

    var pill = $('dataStatus');
    if (!ds || !counts.student) {
      pill.textContent = '未加载数据';
      pill.classList.add('warn');
    } else {
      pill.textContent = '数据 ' + DB.dataVersion(ds) + ' · ' + counts.student + ' 名考生'
        + (ds.meta && ds.meta.editedBy ? ' · 最后编辑 ' + ds.meta.editedBy : '');
      pill.classList.remove('warn');
    }

    renderHomeSnapshot();
    renderDataTable();
    renderTierPreview();
    renderRunPanel();
  }

  function renderHomeSnapshot() {
    var ds = currentDataset();
    var box = $('homeSnapshot');
    if (!ds || !(ds.students || []).length) {
      box.className = 'empty-hint';
      box.innerHTML = '尚未载入数据。点击上方"载入预测试数据集"，或前往"基础数据管理"生成。';
      return;
    }
    box.className = '';
    box.innerHTML = '<table><thead><tr><th>项目</th><th class="num">数量</th><th>说明</th></tr></thead><tbody>' +
      '<tr><td>初中</td><td class="num">' + ds.juniors.length + '</td><td>考生来源学校</td></tr>' +
      '<tr><td>高中</td><td class="num">' + ds.seniors.length + '</td><td>含第三批示范性高中与第四批非示范高中</td></tr>' +
      '<tr><td>考生</td><td class="num">' + ds.students.length + '</td><td>总分与同分序号</td></tr>' +
      '<tr><td>招生计划</td><td class="num">' + ds.plans.length + '</td><td>自招 / 名额分配 / 统招</td></tr>' +
      '<tr><td>自招资格</td><td class="num">' + ds.qualifications.length + '</td><td>含考核排名</td></tr>' +
      '<tr><td>志愿</td><td class="num">' + ds.preferences.length + '</td><td>批次与志愿序号</td></tr>' +
      '</tbody></table>' +
      '<p class="hint" style="margin:10px 0 0">数据版本：<b>' + esc(DB.dataVersion(ds)) + '</b>' +
      (ds.meta && ds.meta.seed ? ' · 随机种子：' + esc(ds.meta.seed) : '') +
      (ds.meta && ds.meta.editedBy ? ' · 最后编辑人：' + esc(ds.meta.editedBy) : '') + '</p>';
  }

  // ---------------- 数据管理 ----------------
  function schoolName(ds, id) {
    var index = DB.schoolIndex(ds || {});
    return index[id] ? index[id].name : id;
  }

  function opButtons(sub, kind, index) {
    return '<td class="ops"><button class="btn btn-sm" data-edit-sub="' + sub + '" data-edit-kind="' + (kind || '') +
      '" data-edit-index="' + index + '">编辑</button> <button class="btn btn-sm" data-del-sub="' + sub +
      '" data-del-kind="' + (kind || '') + '" data-del-index="' + index + '">删除</button></td>';
  }

  function renderDataTable() {
    var ds = currentDataset();
    var wrap = $('dataTable');
    if (!ds || !(ds.students || []).length) {
      wrap.innerHTML = '<div class="empty-hint">暂无数据。可载入小数据集或使用上方生成器。</div>';
      return;
    }
    var limit = 300;
    var rows = '';
    var sub = App.sub;

    if (sub === 'school') {
      (ds.juniors || []).slice(0, limit).forEach(function (j, i) {
        rows += '<tr><td>' + esc(j.id) + '</td><td>' + esc(j.name) + '</td><td>初中</td><td>—</td><td>—</td><td>—</td><td class="num">—</td>' + opButtons('school', 'junior', i) + '</tr>';
      });
      (ds.seniors || []).slice(0, limit).forEach(function (s, i) {
        rows += '<tr><td>' + esc(s.id) + '</td><td>' + esc(s.name) + '</td><td>' +
          (s.batch === 3 ? '示范高中' : '非示范高中') + '</td><td>第' + s.batch + '批</td><td>' +
          (s.hasSelfAdmission ? '是' : '否') + '</td><td>' + (s.hasQuotaAllocation ? '是' : '否') + '</td><td class="num">' +
          numberOr(s.totalPlan, 0) + '</td>' + opButtons('school', 'senior', i) + '</tr>';
      });
      wrap.innerHTML = '<table><thead><tr><th>编号</th><th>名称</th><th>类型</th><th>统招批次</th><th>自招</th><th>名额分配</th><th class="num">总计划</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
      return;
    }

    if (sub === 'student') {
      var p = params();
      var list = (ds.students || []).slice(0, limit);
      list.forEach(function (s, i) {
        var tier = Rules.tierOf(s.score, p);
        rows += '<tr><td>' + esc(s.id) + '</td><td>' + esc(s.name) + '</td><td>' + esc(schoolName(ds, s.juniorId)) +
          '</td><td class="num">' + s.score + '</td><td class="num">' + s.tieNo + '</td><td>' +
          (tier ? '第' + tier + '梯度' : '低于 L') + '</td>' + opButtons('student', '', i) + '</tr>';
      });
      wrap.innerHTML = '<table><thead><tr><th>编号</th><th>姓名</th><th>所属初中</th><th class="num">总分</th><th class="num">同分序号</th><th>梯度</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        (ds.students.length > limit ? '<p class="hint">仅显示前 ' + limit + ' 条，共 ' + ds.students.length + ' 条。</p>' : '');
      return;
    }

    if (sub === 'plan') {
      (ds.plans || []).slice(0, limit).forEach(function (pl, i) {
        var category = pl.category === 'self_admission' ? '自主招生' : (pl.category === 'quota_allocation' ? '名额分配' : '统招');
        rows += '<tr><td>' + esc(pl.id) + '</td><td>' + esc(schoolName(ds, pl.schoolId)) + '</td><td class="num">' + pl.batch +
          '</td><td>' + category + '</td><td class="num">' + pl.initialQuota + '</td><td class="num">' + pl.controlLine +
          '</td><td>' + (pl.quotaJuniorId ? esc(schoolName(ds, pl.quotaJuniorId)) : '—') + '</td>' + opButtons('plan', '', i) + '</tr>';
      });
      wrap.innerHTML = '<table><thead><tr><th>计划编号</th><th>高中</th><th class="num">批次</th><th>类别</th><th class="num">初始名额</th><th class="num">控制线</th><th>生源初中</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
      return;
    }

    if (sub === 'qual') {
      (ds.qualifications || []).slice(0, limit).forEach(function (q, i) {
        rows += '<tr><td>' + esc(q.studentId) + '</td><td>' + esc(schoolName(ds, q.schoolId)) + '</td><td>' +
          (q.qualified ? '<span class="badge ok">具备</span>' : '<span class="badge err">不具备</span>') +
          '</td><td class="num">' + numberOr(q.rank, '—') + '</td>' + opButtons('qual', '', i) + '</tr>';
      });
      wrap.innerHTML = '<table><thead><tr><th>考生</th><th>高中</th><th>资格状态</th><th class="num">考核排名</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
      return;
    }

    if (sub === 'pref') {
      var planIndex = DB.planIndex(ds);
      (ds.preferences || []).slice(0, limit).forEach(function (pr, i) {
        var plan = planIndex[pr.planId];
        rows += '<tr><td>' + esc(pr.studentId) + '</td><td class="num">' + pr.batch + '</td><td class="num">' + pr.order +
          '</td><td>' + esc(pr.planId) + '</td><td>' + esc(plan ? schoolName(ds, plan.schoolId) : '—') + '</td>' + opButtons('pref', '', i) + '</tr>';
      });
      wrap.innerHTML = '<table><thead><tr><th>考生</th><th class="num">批次</th><th class="num">志愿序号</th><th>目标计划</th><th>目标高中</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
    }
  }

  // ---------------- 单条录入 / 修改 / 删除 ----------------
  var editState = null;

  function arrayKey(sub) {
    return { student: 'students', plan: 'plans', qual: 'qualifications', pref: 'preferences' }[sub];
  }

  function arrayOf(sub, kind) {
    var ds = currentDataset() || {};
    if (sub === 'school') {
      return kind === 'junior' ? (ds.juniors || []) : (ds.seniors || []);
    }
    return ds[arrayKey(sub)] || [];
  }

  function defaultRecord(sub, kind) {
    if (sub === 'school') {
      return kind === 'junior'
        ? { id: '', name: '', kind: 'junior' }
        : { id: '', name: '', kind: 'senior', type: 'demonstration', batch: 3, hasSelfAdmission: false, hasQuotaAllocation: false, totalPlan: 0 };
    }
    if (sub === 'student') return { id: '', name: '', juniorId: '', score: 600, tieNo: 1 };
    if (sub === 'plan') return { id: '', year: 2026, schoolId: '', batch: 3, category: 'unified', initialQuota: 1, controlLine: 600, quotaJuniorId: null };
    if (sub === 'qual') return { id: '', year: 2026, studentId: '', schoolId: '', qualified: true, rank: 1 };
    return { id: '', year: 2026, studentId: '', batch: 3, order: 1, planId: '' };
  }

  function currentEditRecord() {
    if (!editState) return null;
    if (editState.isNew) return defaultRecord(editState.sub, editState.kind);
    return arrayOf(editState.sub, editState.kind)[editState.index] || null;
  }

  function optionsHtml(list, selected, valueKey, labelKey) {
    return list.map(function (item) {
      var value = item[valueKey];
      var label = item[labelKey] || value;
      return '<option value="' + esc(value) + '"' + (String(value) === String(selected) ? ' selected' : '') + '>' +
        esc(value + ' ' + label) + '</option>';
    }).join('');
  }

  function renderEditFields() {
    var box = $('editFields');
    if (!box) return;
    var ds = currentDataset() || {};
    var rec = currentEditRecord();
    if (!rec) {
      $('editTitle').textContent = '单条录入与修改';
      box.innerHTML = '<span class="hint">点击上方表格的"编辑"载入记录，或点击"新增"创建一条。</span>';
      return;
    }
    var sub = editState.sub;
    var kind = editState.kind;
    $('editTitle').textContent = (editState.isNew ? '新增' : '编辑') + '：' + ({
      school: '学校', student: '考生', plan: '招生计划', qual: '自招资格', pref: '志愿'
    }[sub]) + (sub === 'school' ? (kind === 'junior' ? '（初中）' : '（高中）') : '');
    var html = '';

    if (sub === 'school') {
      html += '<label>编号 <input id="ef_id" type="text" value="' + esc(rec.id) + '"' + (editState.isNew ? '' : ' readonly') + '></label>';
      html += '<label>名称 <input id="ef_name" type="text" value="' + esc(rec.name) + '"></label>';
      if (kind === 'senior') {
        html += '<label>高中类型 <select id="ef_type">' +
          '<option value="demonstration"' + (rec.type !== 'non_demonstration' ? ' selected' : '') + '>示范性</option>' +
          '<option value="non_demonstration"' + (rec.type === 'non_demonstration' ? ' selected' : '') + '>非示范性</option></select></label>';
        html += '<label>统招批次 <select id="ef_batch">' +
          '<option value="3"' + (rec.batch !== 4 ? ' selected' : '') + '>第三批</option>' +
          '<option value="4"' + (rec.batch === 4 ? ' selected' : '') + '>第四批</option></select></label>';
        html += '<label class="check"><input id="ef_self" type="checkbox"' + (rec.hasSelfAdmission ? ' checked' : '') + '> 设自主招生</label>';
        html += '<label class="check"><input id="ef_quota" type="checkbox"' + (rec.hasQuotaAllocation ? ' checked' : '') + '> 设名额分配</label>';
        html += '<label>总计划 <input id="ef_total" type="number" min="0" value="' + numberOr(rec.totalPlan, 0) + '"></label>';
      }
    } else if (sub === 'student') {
      html += '<label>编号 <input id="ef_id" type="text" value="' + esc(rec.id) + '"' + (editState.isNew ? '' : ' readonly') + '></label>';
      html += '<label>姓名 <input id="ef_name" type="text" value="' + esc(rec.name) + '"></label>';
      html += '<label>所属初中 <select id="ef_junior"><option value="">请选择</option>' + optionsHtml(ds.juniors || [], rec.juniorId, 'id', 'name') + '</select></label>';
      html += '<label>总分 <input id="ef_score" type="number" min="0" max="900" value="' + rec.score + '"></label>';
      html += '<label>同分序号 <input id="ef_tie" type="number" min="1" value="' + rec.tieNo + '"></label>';
    } else if (sub === 'plan') {
      html += '<label>计划编号 <input id="ef_id" type="text" value="' + esc(rec.id) + '"' + (editState.isNew ? '' : ' readonly') + '></label>';
      html += '<label>年度 <input id="ef_year" type="number" value="' + rec.year + '"></label>';
      html += '<label>高中 <select id="ef_school"><option value="">请选择</option>' + optionsHtml(ds.seniors || [], rec.schoolId, 'id', 'name') + '</select></label>';
      html += '<label>批次 <select id="ef_batch">' + [1, 2, 3, 4].map(function (b) {
        return '<option value="' + b + '"' + (rec.batch === b ? ' selected' : '') + '>第' + b + '批</option>';
      }).join('') + '</select></label>';
      html += '<label>类别 <select id="ef_category">' +
        '<option value="self_admission"' + (rec.category === 'self_admission' ? ' selected' : '') + '>自主招生</option>' +
        '<option value="quota_allocation"' + (rec.category === 'quota_allocation' ? ' selected' : '') + '>名额分配</option>' +
        '<option value="unified"' + (rec.category === 'unified' ? ' selected' : '') + '>统招</option></select></label>';
      html += '<label>初始名额 <input id="ef_quota" type="number" min="0" value="' + rec.initialQuota + '"></label>';
      html += '<label>控制线 <input id="ef_line" type="number" min="0" value="' + rec.controlLine + '"></label>';
      html += '<label>生源初中 <select id="ef_quota_junior"><option value="">（仅名额分配）</option>' + optionsHtml(ds.juniors || [], rec.quotaJuniorId || '', 'id', 'name') + '</select></label>';
    } else if (sub === 'qual') {
      html += '<label>资格编号 <input id="ef_id" type="text" value="' + esc(rec.id) + '"' + (editState.isNew ? '' : ' readonly') + '></label>';
      html += '<label>年度 <input id="ef_year" type="number" value="' + rec.year + '"></label>';
      html += '<label>考生 <select id="ef_student"><option value="">请选择</option>' + optionsHtml(ds.students || [], rec.studentId, 'id', 'name') + '</select></label>';
      html += '<label>高中 <select id="ef_school"><option value="">请选择</option>' + optionsHtml(ds.seniors || [], rec.schoolId, 'id', 'name') + '</select></label>';
      html += '<label class="check"><input id="ef_qualified" type="checkbox"' + (rec.qualified ? ' checked' : '') + '> 具备资格</label>';
      html += '<label>考核排名 <input id="ef_rank" type="number" min="1" value="' + numberOr(rec.rank, 1) + '"></label>';
    } else {
      html += '<label>志愿编号 <input id="ef_id" type="text" value="' + esc(rec.id) + '"' + (editState.isNew ? '' : ' readonly') + '></label>';
      html += '<label>年度 <input id="ef_year" type="number" value="' + rec.year + '"></label>';
      html += '<label>考生 <select id="ef_student"><option value="">请选择</option>' + optionsHtml(ds.students || [], rec.studentId, 'id', 'name') + '</select></label>';
      html += '<label>批次 <select id="ef_batch">' + [1, 2, 3, 4].map(function (b) {
        return '<option value="' + b + '"' + (rec.batch === b ? ' selected' : '') + '>第' + b + '批</option>';
      }).join('') + '</select></label>';
      html += '<label>志愿序号 <input id="ef_order" type="number" min="1" max="6" value="' + rec.order + '"></label>';
      html += '<label>目标计划 <select id="ef_plan"><option value="">请选择</option>' + optionsHtml(ds.plans || [], rec.planId, 'id', 'id') + '</select></label>';
    }
    box.innerHTML = html;
  }

  function readEditFields() {
    var sub = editState.sub;
    var kind = editState.kind;
    var rec = currentEditRecord();
    var out = {};
    function val(id) { var el = $(id); return el ? el.value : ''; }
    function num(id, fallback) { var n = Number(val(id)); return isFinite(n) ? n : fallback; }
    function bool(id) { var el = $(id); return !!(el && el.checked); }

    if (sub === 'school') {
      out.id = val('ef_id').trim();
      out.name = val('ef_name').trim();
      out.kind = kind;
      if (kind === 'senior') {
        out.type = val('ef_type');
        out.batch = num('ef_batch', 3);
        out.hasSelfAdmission = bool('ef_self');
        out.hasQuotaAllocation = bool('ef_quota');
        out.totalPlan = num('ef_total', 0);
        if (out.batch === 4) {
          out.hasSelfAdmission = false;
          out.hasQuotaAllocation = false;
        }
      }
    } else if (sub === 'student') {
      out.id = val('ef_id').trim();
      out.name = val('ef_name').trim();
      out.juniorId = val('ef_junior');
      out.score = num('ef_score', 0);
      out.tieNo = num('ef_tie', 1);
    } else if (sub === 'plan') {
      out.id = val('ef_id').trim();
      out.year = num('ef_year', 2026);
      out.schoolId = val('ef_school');
      out.batch = num('ef_batch', 3);
      out.category = val('ef_category');
      out.initialQuota = num('ef_quota', 0);
      out.controlLine = num('ef_line', 600);
      out.quotaJuniorId = val('ef_quota_junior') || null;
    } else if (sub === 'qual') {
      out.id = val('ef_id').trim();
      out.year = num('ef_year', 2026);
      out.studentId = val('ef_student');
      out.schoolId = val('ef_school');
      out.qualified = bool('ef_qualified');
      out.rank = num('ef_rank', 1);
    } else {
      out.id = val('ef_id').trim();
      out.year = num('ef_year', 2026);
      out.studentId = val('ef_student');
      out.batch = num('ef_batch', 3);
      out.order = num('ef_order', 1);
      out.planId = val('ef_plan');
    }
    if (!out.id) {
      out.id = { school: 'S', student: 'S', plan: 'P', qual: 'Q', pref: 'PF' }[sub] + Date.now();
    }
    return out;
  }

  function saveRecord() {
    if (!editState) { toast('请先新增或选择一条记录', 'err'); return; }
    var ds = currentDataset();
    var rec = readEditFields();
    var list = arrayOf(editState.sub, editState.kind);
    var backup = list.slice();
    if (editState.isNew) {
      list.push(rec);
    } else {
      list[editState.index] = rec;
    }
    var report = DB.validate(ds);
    renderValidation(report);
    if (!report.ok) {
      list.length = 0;
      Array.prototype.push.apply(list, backup);
      toast('校验未通过：' + report.errors[0], 'err');
      return;
    }
    applyDataset(ds, '记录已保存并写入 MySQL');
    editState = null;
    renderEditFields();
  }

  function deleteRecord() {
    if (!editState || editState.isNew) { toast('请先在表格中选择一条记录', 'err'); return; }
    var list = arrayOf(editState.sub, editState.kind);
    var rec = list[editState.index];
    if (!rec) return;
    if (!confirm('确定删除 ' + (rec.id || rec.name || '该记录') + ' 吗？')) return;
    list.splice(editState.index, 1);
    var ds = currentDataset();
    var report = DB.validate(ds);
    renderValidation(report);
    if (!report.ok) {
      toast('删除后数据校验未通过，已取消：' + report.errors[0], 'err');
      DB.getDataset().then(function (fresh) {
        App.dataset = fresh;
        DB.setCache(fresh);
        refreshDatasetViews();
      });
      return;
    }
    applyDataset(ds, '记录已删除');
    editState = null;
    renderEditFields();
  }

  function generateData() {
    var opts = {
      seed: Number($('genSeed').value) || 20261117,
      year: Number($('paramYear').value) || 2026,
      juniorCount: Number($('genJunior').value) || 6,
      seniorCount: Number($('genSenior').value) || 8,
      studentCount: Number($('genStudents').value) || 120,
      planEach: Number($('genPlanEach').value) || 0,
      withSelf: $('genSelfAdmission').checked,
      withQuota: $('genQuota').checked,
      controlLine: Number($('paramL').value) || 492,
      firstTier: Number($('paramG1').value) || 700,
      delta: Number($('paramDelta').value) || 40
    };
    var btn = $('btnGenerate');
    btn.disabled = true;
    btn.textContent = '生成中…';
    toast('服务端正在生成 ' + opts.studentCount + ' 名考生的数据，请稍候…');
    DB.generate(opts).then(function (summary) {
      return DB.getDataset().then(function (ds) {
        applyDataset(ds, '已生成数据：' + summary.studentCount + ' 名考生、' + summary.planCount
          + ' 条计划（种子 ' + summary.seed + '，用时 ' + summary.elapsedMs + ' ms）', { skipSave: true });
        var check = DB.validate(ds);
        renderValidation(check);
        if (!check.ok) toast('数据已生成，但存在 ' + check.errors.length + ' 项校验问题', 'err');
      });
    }).catch(function (e) {
      toast('生成失败：' + e.message, 'err');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '生成并载入';
    });
  }

  function renderValidation(report) {
    var box = $('validationResult');
    if (!report) { box.innerHTML = ''; return; }
    var html = '<div style="margin-top:12px">';
    if (report.ok) {
      html += '<span class="badge ok">校验通过</span> 数据可用于投档。';
    } else {
      html += '<span class="badge err">校验未通过（' + report.errors.length + ' 项）</span>';
      html += '<ul style="margin:8px 0 0;padding-left:20px;color:#a92c25">' +
        report.errors.slice(0, 30).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>';
      if (report.errors.length > 30) html += '<p class="hint">仅显示前 30 项。</p>';
    }
    if (report.warnings && report.warnings.length) {
      html += '<p class="hint" style="margin-top:8px">提醒：' + esc(report.warnings.join('；')) + '</p>';
    }
    html += '</div>';
    box.innerHTML = html;
  }

  function download(filename, content, type) {
    var blob = new Blob([content], { type: type || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ---------------- 投档执行 ----------------
  function renderTierPreview() {
    var box = $('tierPreview');
    if (!box) return;
    var p = params();
    if (!isFinite(p.L) || !isFinite(p.G1) || !isFinite(p.delta) || p.delta <= 0 || p.G1 < p.L) {
      box.innerHTML = '<span class="badge err">参数非法：需满足 G₁ ≥ L 且 Δ > 0</span>';
      return;
    }
    box.innerHTML = Rules.tierLines(p).map(function (t) {
      return '<span class="tier-chip"><b>第' + t.tier + '梯度</b> ' + esc(t.label.replace(/^第\d+梯度\s*/, '')) + '</span>';
    }).join('');
  }

  function runEngine(maxBatch) {
    var ds = currentDataset();
    if (!ds) { toast('请先载入数据', 'err'); return null; }
    var check = DB.validate(ds);
    renderValidation(check);
    if (!check.ok) {
      toast('运行前校验未通过，已阻止投档', 'err');
      return null;
    }
    var p = params();
    if (!(p.G1 >= p.L) || !(p.delta > 0)) {
      toast('规则参数非法：需满足 G₁ ≥ L 且 Δ > 0', 'err');
      return null;
    }
    var badPlan = ds.plans.filter(function (pl) { return Number(pl.controlLine) < p.L; });
    if (badPlan.length) {
      toast('有 ' + badPlan.length + ' 条计划控制线低于 L，请调整计划或降低 L', 'err');
      return null;
    }

    $('runStatus').className = 'empty-hint';
    $('runStatus').textContent = '正在启动后台投档…';
    return DB.run(p, maxBatch, function (status, runId) {
      $('runStatus').textContent = '后台投档运行中 · ' + runId + ' · 状态 ' + status.status + '…';
    }).then(function (result) {
      App.result = result;
      App.batchProgress = maxBatch;
      App.sessionResults.unshift(result);
      if (App.sessionResults.length > 3) App.sessionResults.pop();
      App.statsRunId = result.runId;

      renderRunPanel();
      renderStats();
      renderHistory();

      if (result.violations.length) toast('投档完成，但存在 ' + result.violations.length + ' 项硬约束违规', 'err');
      else toast('投档完成：录取 ' + result.stats.admittedCount + ' 人，违规 0', 'ok');
      return result;
    }).catch(function (e) {
      $('runStatus').className = 'empty-hint';
      $('runStatus').textContent = '投档未执行：' + e.message;
      toast('投档失败：' + e.message, 'err');
      return null;
    });
  }

  function renderRunPanel() {
    var status = $('runStatus');
    var progress = $('runProgress');
    var transfers = $('transferTable');
    if (!status) return;
    var r = App.result;

    if (!r) {
      status.className = 'empty-hint';
      status.textContent = '请先载入数据并校验，然后完整运行或按批执行。';
      progress.innerHTML = '';
      transfers.innerHTML = '<div class="empty-hint">暂无结转记录</div>';
      return;
    }

    status.className = '';
    status.innerHTML = '运行 <b>' + esc(r.runId) + '</b> · 数据版本 <b>' + esc(r.dataVersion) + '</b> · 执行批次：' +
      (r.maxBatch >= 4 ? '全部执行' : '第 1–' + r.maxBatch + ' 批') +
      ' · 参数 L=' + r.params.L + '，G₁=' + r.params.G1 + '，Δ=' + r.params.delta +
      ' · 录取 <b>' + r.stats.admittedCount + '</b> / ' + r.stats.studentCount +
      ' 人 · 完成率 <b>' + pct(r.stats.completionRate) + '</b>';

    var rows = r.stats.batchStats.map(function (b) {
      return '<tr><td>第 ' + b.batch + ' 批</td><td class="num">' + b.planCount + '</td><td class="num">' + b.effective +
        '</td><td class="num">' + b.admitted + '</td><td class="num">' + b.remaining + '</td><td class="num">' + pct(b.completionRate) +
        '</td><td>' + (b.planCount === 0 ? '<span class="badge">未执行</span>' : (b.remaining === 0 ? '<span class="badge ok">已满</span>' : '<span class="badge warn">有余额</span>')) + '</td></tr>';
    }).join('');

    var constraintRows = r.constraints.map(function (c) {
      return '<tr><td>' + esc(c.id) + '</td><td>' + esc(c.name) + '</td><td>' +
        (c.ok ? '<span class="badge ok">通过</span>' : '<span class="badge err">违规</span>') + '</td><td>' + esc(c.detail) + '</td></tr>';
    }).join('');

    progress.innerHTML =
      '<h4 style="margin:14px 0 8px;font-size:13px">分批进度</h4>' +
      '<div class="table-wrap"><table><thead><tr><th>批次</th><th class="num">计划数</th><th class="num">有效名额</th><th class="num">录取</th><th class="num">剩余</th><th class="num">完成率</th><th>状态</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<h4 style="margin:16px 0 8px;font-size:13px">系统硬约束</h4>' +
      '<div class="table-wrap"><table><thead><tr><th>编号</th><th>约束</th><th>结果</th><th>说明</th></tr></thead><tbody>' + constraintRows + '</tbody></table></div>';

    if (!r.transfers.length) {
      transfers.innerHTML = '<div class="empty-hint">本轮没有名额结转（第一、二批计划均已录满，或没有对应第三批统招计划）</div>';
    } else {
      transfers.innerHTML = '<table><thead><tr><th class="num">序号</th><th>来源批次</th><th>来源计划</th><th>转入计划</th><th class="num">名额</th><th>说明</th></tr></thead><tbody>' +
        r.transfers.map(function (t) {
          return '<tr><td class="num">' + t.seq + '</td><td>第 ' + t.batch + ' 批</td><td>' + esc(t.fromPlanId) + '</td><td>' +
            esc(t.toPlanId) + '</td><td class="num">' + t.amount + '</td><td>' +
            (t.aggregated ? '按高中汇总后结转（该校剩余 ' + t.schoolRemaining + '）' : '未完成名额转入本校第三批统招') + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
  }

  // ---------------- 查询 ----------------
  function renderQuery() {
    var box = $('queryResult');
    var r = App.result;
    var ds = currentDataset();
    if (!r || !ds) {
      box.className = 'table-wrap';
      box.innerHTML = '<div class="empty-hint">请先运行投档，再查询。</div>';
      return;
    }
    var mode = $('queryMode').value;
    var key = $('queryKey').value.trim();
    var planIndex = DB.planIndex(ds);
    var matched = [];
    var html = '';

    if (mode === 'student') {
      var outcomes = r.studentOutcomeList.filter(function (o) {
        return !key || o.studentId.indexOf(key) >= 0 || (o.studentName || '').indexOf(key) >= 0;
      });
      matched = outcomes;
      html = '<table><thead><tr><th>考生</th><th>姓名</th><th>初中</th><th class="num">总分</th><th class="num">梯度</th><th>结果</th><th>说明</th></tr></thead><tbody>' +
        outcomes.slice(0, 200).map(function (o) {
          return '<tr><td>' + esc(o.studentId) + '</td><td>' + esc(o.studentName) + '</td><td>' + esc(schoolName(ds, o.juniorId)) +
            '</td><td class="num">' + o.score + '</td><td class="num">' + (o.tier || '—') + '</td><td>' +
            (o.admitted ? '<span class="badge ok">录取</span>' : '<span class="badge err">未录取</span>') +
            '</td><td>' + esc(o.reason) + '</td></tr>';
        }).join('') + '</tbody></table>';
      if (outcomes.length === 1) {
        var one = outcomes[0];
        html += '<h4 style="margin:16px 0 8px;font-size:13px">志愿处理轨迹</h4>' +
          '<table><thead><tr><th class="num">批次</th><th class="num">志愿序号</th><th>目标高中</th><th>计划</th><th>状态</th><th>原因</th></tr></thead><tbody>' +
          one.trail.map(function (t) {
            return '<tr><td class="num">' + t.batch + '</td><td class="num">' + t.order + '</td><td>' + esc(t.schoolName) +
              '</td><td>' + esc(t.planId) + '</td><td>' + (t.status === '录取' ? '<span class="badge ok">录取</span>' : '<span class="badge">' + esc(t.status) + '</span>') +
              '</td><td>' + esc(t.reason) + '</td></tr>';
          }).join('') + '</tbody></table>';
      }
    } else if (mode === 'school') {
      var schools = (ds.seniors || []).filter(function (s) {
        return !key || s.id.indexOf(key) >= 0 || (s.name || '').indexOf(key) >= 0;
      });
      var rows = '';
      schools.forEach(function (s) {
        r.planStats.filter(function (ps) { return ps.schoolId === s.id; }).forEach(function (ps) {
          rows += '<tr><td>' + esc(s.name) + '</td><td>' + esc(ps.planId) + '</td><td class="num">' + ps.batch + '</td><td>' + ps.category +
            '</td><td class="num">' + ps.effective + '</td><td class="num">' + ps.admitted + '</td><td class="num">' + ps.remaining +
            '</td><td class="num">' + (ps.minScore === null ? '无' : ps.minScore) + '</td><td>' +
            (ps.lastAdmitted ? esc(ps.lastAdmitted.studentId) + '（' + ps.lastAdmitted.score + ' 分，第 ' + ps.lastAdmitted.prefOrder + ' 志愿）' : '无') + '</td></tr>';
        });
      });
      matched = schools;
      html = '<table><thead><tr><th>高中</th><th>计划</th><th class="num">批次</th><th>类别</th><th class="num">有效名额</th><th class="num">录取</th><th class="num">余额</th><th class="num">最低分</th><th>末位考生</th></tr></thead><tbody>' + (rows || '<tr><td colspan="9">没有匹配的高中</td></tr>') + '</tbody></table>';
    } else if (mode === 'junior') {
      var juniors = (ds.juniors || []).filter(function (j) {
        return !key || j.id.indexOf(key) >= 0 || (j.name || '').indexOf(key) >= 0;
      });
      var jrows = '';
      juniors.forEach(function (j) {
        var list = r.studentOutcomeList.filter(function (o) { return o.juniorId === j.id; });
        var admittedCount = list.filter(function (o) { return o.admitted; }).length;
        jrows += '<tr><td>' + esc(j.name) + '</td><td class="num">' + list.length + '</td><td class="num">' + admittedCount +
          '</td><td class="num">' + (list.length - admittedCount) + '</td><td class="num">' +
          (list.length ? pct(admittedCount / list.length) : '—') + '</td></tr>';
      });
      matched = juniors;
      html = '<table><thead><tr><th>初中</th><th class="num">考生数</th><th class="num">录取</th><th class="num">未录取</th><th class="num">录取率</th></tr></thead><tbody>' + (jrows || '<tr><td colspan="5">没有匹配的初中</td></tr>') + '</tbody></table>';
    } else if (mode === 'batch') {
      var batches = r.stats.batchStats.filter(function (b) {
        return !key || String(b.batch) === key || ('第' + b.batch + '批').indexOf(key) >= 0;
      });
      var summaryRows = batches.map(function (b) {
        return '<tr><td>第 ' + b.batch + ' 批</td><td class="num">' + b.planCount + '</td><td class="num">' + b.effective +
          '</td><td class="num">' + b.admitted + '</td><td class="num">' + b.remaining + '</td><td class="num">' + pct(b.completionRate) + '</td></tr>';
      }).join('');
      html = '<h4 style="margin:0 0 8px;font-size:13px">批次汇总</h4>' +
        '<table><thead><tr><th>批次</th><th class="num">计划数</th><th class="num">有效名额</th><th class="num">录取</th><th class="num">余额</th><th class="num">完成率</th></tr></thead><tbody>' +
        (summaryRows || '<tr><td colspan="6">没有匹配的批次</td></tr>') + '</tbody></table>';
      batches.forEach(function (b) {
        var list = r.admissions.filter(function (a) { return a.batch === b.batch; });
        html += '<h4 style="margin:16px 0 8px;font-size:13px">第 ' + b.batch + ' 批录取名单（按投档顺序，共 ' + list.length + ' 人）</h4>' +
          '<table><thead><tr><th class="num">投档顺序</th><th>考生</th><th>姓名</th><th>计划</th><th>高中</th><th class="num">总分</th><th class="num">志愿序号</th></tr></thead><tbody>' +
          (list.slice(0, 200).map(function (a) {
            return '<tr><td class="num">' + a.order + '</td><td>' + esc(a.studentId) + '</td><td>' + esc(a.studentName) +
              '</td><td>' + esc(a.planId) + '</td><td>' + esc(a.schoolName) + '</td><td class="num">' + a.score +
              '</td><td class="num">' + a.prefOrder + '</td></tr>';
          }).join('') || '<tr><td colspan="7">该批次无录取记录</td></tr>') + '</tbody></table>';
      });
    } else {
      var plans = r.planStats.filter(function (ps) {
        return !key || ps.planId.indexOf(key) >= 0 || (ps.schoolName || '').indexOf(key) >= 0;
      });
      matched = plans;
      html = '<table><thead><tr><th>计划</th><th>高中</th><th class="num">批次</th><th class="num">有效名额</th><th class="num">录取</th><th class="num">余额</th><th class="num">最低分</th><th>末位考生</th></tr></thead><tbody>' +
        (plans.map(function (ps) {
          return '<tr><td>' + esc(ps.planId) + '</td><td>' + esc(ps.schoolName) + '</td><td class="num">' + ps.batch +
            '</td><td class="num">' + ps.effective + '</td><td class="num">' + ps.admitted + '</td><td class="num">' + ps.remaining +
            '</td><td class="num">' + (ps.minScore === null ? '无' : ps.minScore) + '</td><td>' +
            (ps.lastAdmitted ? esc(ps.lastAdmitted.studentId) + '（' + ps.lastAdmitted.score + ' 分）' : '无') + '</td></tr>';
        }).join('') || '<tr><td colspan="8">没有匹配的计划</td></tr>') + '</tbody></table>';

      if (plans.length === 1) {
        var detail = r.admissions.filter(function (a) { return a.planId === plans[0].planId; });
        html += '<h4 style="margin:16px 0 8px;font-size:13px">录取名单（按投档顺序）</h4>' +
          '<table><thead><tr><th class="num">投档顺序</th><th>考生</th><th class="num">总分</th><th class="num">同分序号</th><th class="num">志愿序号</th><th>初中</th></tr></thead><tbody>' +
          detail.map(function (a) {
            return '<tr><td class="num">' + a.order + '</td><td>' + esc(a.studentId) + '</td><td class="num">' + a.score +
              '</td><td class="num">' + a.tieNo + '</td><td class="num">' + a.prefOrder + '</td><td>' + esc(schoolName(ds, a.juniorId)) + '</td></tr>';
          }).join('') + '</tbody></table>';
      }
    }

    box.className = 'table-wrap';
    box.innerHTML = html;
  }

  // ---------------- 统计 ----------------
  function renderStats() {
    var select = $('statsRunSelect');
    if (!select) return;
    select.innerHTML = App.sessionResults.map(function (r) {
      return '<option value="' + esc(r.runId) + '">' + esc(r.runId) + '（' + (r.maxBatch >= 4 ? '完整运行' : '第1–' + r.maxBatch + '批') + '）</option>';
    }).join('');
    if (!App.sessionResults.length) {
      select.innerHTML = '<option value="">暂无运行记录</option>';
    }
    if (App.statsRunId) select.value = App.statsRunId;

    var r = App.result;
    var cards = $('statsCards');
    var dist = $('scoreDistribution');
    var planStats = $('planStats');
    if (!r) {
      cards.innerHTML = '<div class="empty-hint">请先运行投档</div>';
      dist.innerHTML = '';
      planStats.innerHTML = '<div class="empty-hint">请先运行投档</div>';
      return;
    }
    var s = r.stats;
    cards.innerHTML = [
      ['招生计划数', s.planCount, '含自招、名额分配与统招'],
      ['有效名额', s.effectiveTotal, '初始 + 转入 − 转出'],
      ['录取人数', s.admittedTotal, '占有效名额 ' + pct(s.completionRate)],
      ['未录取人数', s.unadmittedCount, '可查询具体原因'],
      ['录取最高分', numberOr(s.maxScore, '无'), '最低分 ' + numberOr(s.minScore, '无')],
      ['计划余额', s.remainingTotal, '第三、四批余缺不互转']
    ].map(function (row) {
      return '<div class="stat-card"><div class="k">' + row[0] + '</div><div class="v">' + row[1] +
        '</div><div class="s">' + row[2] + '</div></div>';
    }).join('');

    var maxCount = 1;
    s.distribution.forEach(function (b) { if (b.count > maxCount) maxCount = b.count; });
    dist.innerHTML = s.distribution.map(function (b) {
      var width = (b.count / maxCount * 100).toFixed(1);
      return '<div class="bar-row"><span>' + b.label + '</span><span class="bar-track"><span class="bar-fill" style="width:' + width + '%"></span></span><span class="bar-val">' + b.count + ' 人</span></div>';
    }).join('');

    var planLimit = 300;
    var planRows = r.planStats.slice(0, planLimit).map(function (ps) {
      var category = ps.category === 'self_admission' ? '自主招生' : (ps.category === 'quota_allocation' ? '名额分配' : '统招');
      return '<tr><td>' + esc(ps.planId) + '</td><td>' + esc(ps.schoolName) + '</td><td class="num">' + ps.batch +
        '</td><td>' + category + '</td><td>' + (ps.quotaJuniorName ? esc(ps.quotaJuniorName) : '—') +
        '</td><td class="num">' + ps.initial + '</td><td class="num">' + ps.transferredIn + '</td><td class="num">' + ps.effective +
        '</td><td class="num">' + ps.admitted + '</td><td class="num">' + ps.remaining + '</td><td class="num">' +
        (ps.minScore === null ? '无' : ps.minScore) + '</td><td>' +
        (ps.lastAdmitted ? esc(ps.lastAdmitted.studentId) + '（' + ps.lastAdmitted.score + ' / 第' + ps.lastAdmitted.prefOrder + '志愿）' : '无') + '</td></tr>';
    }).join('');
    planStats.innerHTML = '<table><thead><tr><th>计划</th><th>高中</th><th class="num">批次</th><th>类别</th><th>生源初中</th><th class="num">初始</th><th class="num">转入</th><th class="num">有效</th><th class="num">录取</th><th class="num">余额</th><th class="num">最低分</th><th>末位考生（分/志愿）</th></tr></thead><tbody>' +
      planRows + '</tbody></table>' +
      (r.planStats.length > planLimit ? '<p class="hint">页面仅显示前 ' + planLimit + ' 条计划，共 ' + r.planStats.length + ' 条；完整数据可导出 CSV。</p>' : '');
  }

  function exportStatsCsv() {
    var r = App.result;
    if (!r) { toast('请先运行投档', 'err'); return; }
    var lines = ['计划编号,高中,批次,类别,生源初中,初始名额,转入,转出,有效名额,录取人数,余额,最低录取分,末位考生,末位分数,末位志愿序号,末位同分序号'];
    r.planStats.forEach(function (ps) {
      lines.push([ps.planId, ps.schoolName, ps.batch, ps.category, ps.quotaJuniorName || '', ps.initial, ps.transferredIn,
        ps.transferredOut, ps.effective, ps.admitted, ps.remaining, ps.minScore === null ? '无' : ps.minScore,
        ps.lastAdmitted ? ps.lastAdmitted.studentId : '无', ps.lastAdmitted ? ps.lastAdmitted.score : '无',
        ps.lastAdmitted ? ps.lastAdmitted.prefOrder : '无', ps.lastAdmitted ? ps.lastAdmitted.tieNo : '无'].join(','));
    });
    download('plan-stats-' + r.runId + '.csv', '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
    toast('统计 CSV 已导出', 'ok');
  }

  function exportAdmissionsCsv() {
    var r = App.result;
    if (!r) { toast('请先运行投档', 'err'); return; }
    var ds = currentDataset();
    var lines = ['投档顺序,考生编号,姓名,初中,总分,同分序号,批次,计划,高中,志愿序号'];
    r.admissions.forEach(function (a) {
      lines.push([a.order, a.studentId, a.studentName, schoolName(ds, a.juniorId), a.score, a.tieNo,
        a.batch, a.planId, a.schoolName, a.prefOrder].join(','));
    });
    download('admissions-' + r.runId + '.csv', '\ufeff' + lines.join('\n'), 'text/csv;charset=utf-8');
    toast('录取明细 CSV 已导出', 'ok');
  }

  // ---------------- 滑档案例 ----------------
  function caseBase() {
    return {
      meta: { year: 2026, seed: null, source: 'case', createdAt: new Date().toISOString(), version: '' },
      juniors: [], seniors: [], students: [], plans: [], qualifications: [], preferences: []
    };
  }

  function addCasePref(ds, sid, batch, order, planId) {
    ds.preferences.push({ id: 'PF-' + sid + '-' + batch + '-' + order, year: 2026, studentId: sid, batch: batch, order: order, planId: planId });
  }

  function caseOne(adjusted) {
    var ds = caseBase();
    ds.juniors.push({ id: 'JC', name: '案例初中', kind: 'junior' });
    ds.seniors.push({ id: 'HA', name: 'A 校（示范高中）', kind: 'senior', type: 'demonstration', batch: 3, hasSelfAdmission: false, hasQuotaAllocation: false, totalPlan: 1 });
    ds.seniors.push({ id: 'HB', name: 'B 校（示范高中）', kind: 'senior', type: 'demonstration', batch: 3, hasSelfAdmission: false, hasQuotaAllocation: false, totalPlan: 1 });
    ds.plans.push({ id: 'PA', year: 2026, schoolId: 'HA', batch: 3, category: 'unified', initialQuota: 1, controlLine: 600, quotaJuniorId: null });
    ds.plans.push({ id: 'PB', year: 2026, schoolId: 'HB', batch: 3, category: 'unified', initialQuota: 1, controlLine: 600, quotaJuniorId: null });
    ds.students.push({ id: 'H', name: '高分考生 H', juniorId: 'JC', score: 710, tieNo: 1 });
    ds.students.push({ id: 'L', name: '同梯度考生 L', juniorId: 'JC', score: 690, tieNo: 1 });
    ds.students.push({ id: 'F', name: '占位考生 F', juniorId: 'JC', score: 730, tieNo: 1 });

    addCasePref(ds, 'F', 3, 1, 'PB');
    if (adjusted) {
      addCasePref(ds, 'H', 3, 1, 'PA');
    } else {
      addCasePref(ds, 'H', 3, 1, 'PB');
      addCasePref(ds, 'H', 3, 2, 'PA');
    }
    addCasePref(ds, 'L', 3, 1, 'PA');
    return ds;
  }

  function caseTwo(adjusted) {
    var ds = caseBase();
    ds.juniors.push({ id: 'JC', name: '案例初中', kind: 'junior' });
    ds.seniors.push({ id: 'HS', name: 'S 校（自招）', kind: 'senior', type: 'demonstration', batch: 3, hasSelfAdmission: true, hasQuotaAllocation: false, totalPlan: 1 });
    ds.seniors.push({ id: 'HX', name: 'X 校（第三批热门）', kind: 'senior', type: 'demonstration', batch: 3, hasSelfAdmission: false, hasQuotaAllocation: false, totalPlan: 1 });
    ds.seniors.push({ id: 'HY', name: 'Y 校（第四批热门）', kind: 'senior', type: 'non_demonstration', batch: 4, hasSelfAdmission: false, hasQuotaAllocation: false, totalPlan: 1 });
    ds.seniors.push({ id: 'HZ', name: 'Z 校（有余额）', kind: 'senior', type: 'demonstration', batch: 3, hasSelfAdmission: false, hasQuotaAllocation: false, totalPlan: 2 });
    ds.plans.push({ id: 'PS', year: 2026, schoolId: 'HS', batch: 1, category: 'self_admission', initialQuota: 1, controlLine: 600, quotaJuniorId: null });
    ds.plans.push({ id: 'PX', year: 2026, schoolId: 'HX', batch: 3, category: 'unified', initialQuota: 1, controlLine: 600, quotaJuniorId: null });
    ds.plans.push({ id: 'PZ', year: 2026, schoolId: 'HZ', batch: 3, category: 'unified', initialQuota: 2, controlLine: 600, quotaJuniorId: null });
    ds.plans.push({ id: 'PY', year: 2026, schoolId: 'HY', batch: 4, category: 'unified', initialQuota: 1, controlLine: 600, quotaJuniorId: null });

    ds.students.push({ id: 'HG', name: '高分考生 G', juniorId: 'JC', score: 705, tieNo: 1 });
    ds.students.push({ id: 'Q1', name: '考生 Q1', juniorId: 'JC', score: 715, tieNo: 1 });
    ds.students.push({ id: 'Q2', name: '考生 Q2', juniorId: 'JC', score: 710, tieNo: 1 });
    ds.students.push({ id: 'R1', name: '考生 R1', juniorId: 'JC', score: 720, tieNo: 1 });
    ds.students.push({ id: 'R2', name: '考生 R2', juniorId: 'JC', score: 715, tieNo: 2 });

    ds.qualifications.push({ id: 'Q-Q1', year: 2026, studentId: 'Q1', schoolId: 'HS', qualified: true, rank: 1 });
    ds.qualifications.push({ id: 'Q-Q2', year: 2026, studentId: 'Q2', schoolId: 'HS', qualified: true, rank: 2 });

    addCasePref(ds, 'HG', 1, 1, 'PS');
    if (adjusted) addCasePref(ds, 'HG', 3, 1, 'PZ');
    else addCasePref(ds, 'HG', 3, 1, 'PX');
    addCasePref(ds, 'HG', 4, 1, 'PY');
    addCasePref(ds, 'Q1', 1, 1, 'PS');
    addCasePref(ds, 'Q1', 3, 1, 'PX');
    addCasePref(ds, 'Q2', 3, 1, 'PX');
    addCasePref(ds, 'Q2', 4, 1, 'PY');
    addCasePref(ds, 'R1', 4, 1, 'PY');
    addCasePref(ds, 'R2', 4, 1, 'PY');
    return ds;
  }

  function renderCase(result, studentId) {
    var r = result;
    var o = r.studentOutcome ? r.studentOutcome[studentId] : null;
    if (!o) {
      for (var i = 0; i < r.studentOutcomeList.length; i++) {
        if (r.studentOutcomeList[i].studentId === studentId) { o = r.studentOutcomeList[i]; break; }
      }
    }
    var rows = o.trail.map(function (t) {
      return '<tr><td class="num">' + t.batch + '</td><td class="num">' + t.order + '</td><td>' + esc(t.schoolName) +
        '</td><td>' + (t.status === '录取' ? '<span class="badge ok">录取</span>' : '<span class="badge">' + esc(t.status) + '</span>') +
        '</td><td>' + esc(t.reason) + '</td></tr>';
    }).join('');
    var violations = r.violations.length ? '<p class="badge err">硬约束违规 ' + r.violations.length + ' 项</p>' : '<p class="badge ok">硬约束全部通过</p>';
    return {
      html: '<h4 style="margin:0 0 6px;font-size:13px">' + (o.admitted ? '<span class="badge ok">已录取</span>' : '<span class="badge err">未录取</span>') +
        ' ' + esc(o.reason) + '</h4>' +
        (o.admitted ? '<p class="hint">录取去向：' + esc(o.schoolId) + '（第 ' + o.batch + ' 批，第 ' + o.prefOrder + ' 志愿，投档顺序 ' + o.placementOrder + '）</p>' : '') +
        '<table><thead><tr><th class="num">批次</th><th class="num">志愿</th><th>目标高中</th><th>状态</th><th>原因</th></tr></thead><tbody>' + rows + '</tbody></table>' + violations,
      result: r,
      outcome: o
    };
  }

  function runCaseOne() {
    var p = { year: 2026, L: 600, G1: 720, delta: 40 };
    var box = $('caseOneResult');
    box.innerHTML = '<div class="empty-hint">正在调用服务端投档引擎构造案例…</div>';
    Promise.all([DB.preview(caseOne(false), p, 4), DB.preview(caseOne(true), p, 4)]).then(function (results) {
      var before = renderCase(results[0], 'H');
      var after = renderCase(results[1], 'H');
      box.innerHTML = '<div class="compare-grid">' +
        '<div class="compare-col"><h4>调整前：H 第 1 志愿 B 校、第 2 志愿 A 校</h4>' + before.html + '</div>' +
        '<div class="compare-col"><h4>调整后：H 第 1 志愿直接填 A 校</h4>' + after.html + '</div></div>' +
        '<div class="notice" style="margin-top:12px">结论：' + (before.outcome.admitted ? '调整前已录取，案例不成立' :
          (after.outcome.admitted ? '仅调整高分考生 H 的志愿顺序，H 由未录取变为被 A 校录取；L 因名额被 H 占用而落选。说明同梯度下志愿序号直接决定先后。' : '调整后仍未录取，需检查数据')) +
        '</div>';
    }).catch(function (e) {
      box.innerHTML = '<div class="empty-hint">案例运行失败：' + esc(e.message) + '</div>';
      toast('案例运行失败：' + e.message, 'err');
    });
  }

  function runCaseTwo() {
    var p = { year: 2026, L: 600, G1: 700, delta: 40 };
    var box = $('caseTwoResult');
    box.innerHTML = '<div class="empty-hint">正在调用服务端投档引擎构造案例…</div>';
    Promise.all([DB.preview(caseTwo(false), p, 4), DB.preview(caseTwo(true), p, 4)]).then(function (results) {
      var before = renderCase(results[0], 'HG');
      var after = renderCase(results[1], 'HG');
      box.innerHTML = '<div class="compare-grid">' +
        '<div class="compare-col"><h4>调整前：G 第一批自招未获资格，第三批报 X 校</h4>' + before.html + '</div>' +
        '<div class="compare-col"><h4>调整后：G 第三批改报有余额的 Z 校</h4>' + after.html + '</div></div>' +
        '<div class="notice" style="margin-top:12px">结论：' + (before.outcome.admitted ? '调整前已录取，案例不成立' :
          (after.outcome.admitted ? '全部批次结束后仍未录取的高分考生 G，仅把第三批志愿改到有余额的 Z 校即被录取，未录取原因是热门校计划已满。' : '调整后仍未录取，需检查数据')) +
        '</div>';
    }).catch(function (e) {
      box.innerHTML = '<div class="empty-hint">案例运行失败：' + esc(e.message) + '</div>';
      toast('案例运行失败：' + e.message, 'err');
    });
  }

  // ---------------- 预测试 ----------------
  function renderTests() {
    $('testSummary').innerHTML = '<div class="empty-hint">正在运行服务端预测试（13 个场景）…</div>';
    DB.getTests().then(function (data) {
      var results = data.results || [];
      var pass = data.passed;
      $('testSummary').innerHTML = '<div class="stat-cards">' +
        '<div class="stat-card"><div class="k">通过</div><div class="v">' + pass + '/' + data.total + '</div><div class="s">人工预期对照</div></div>' +
        '<div class="stat-card"><div class="k">失败</div><div class="v">' + (data.total - pass) + '</div><div class="s">应为 0</div></div>' +
        '</div>';
      $('testResults').innerHTML = '<table><thead><tr><th>编号</th><th>场景</th><th>结果</th><th>人工预期对照</th></tr></thead><tbody>' +
        results.map(function (r) {
          return '<tr><td>' + r.code + '</td><td>' + esc(r.name) + '</td><td>' +
            (r.pass ? '<span class="badge ok">通过</span>' : '<span class="badge err">失败</span>') + '</td><td>' + esc(r.detail) + '</td></tr>';
        }).join('') + '</tbody></table>';
      toast('预测试完成：' + pass + '/' + data.total + ' 通过', pass === data.total ? 'ok' : 'err');
    }).catch(function (e) {
      $('testSummary').innerHTML = '<div class="empty-hint">预测试执行失败：' + esc(e.message) + '</div>';
      toast('预测试执行失败：' + e.message, 'err');
    });
  }

  function renderFixture() {
    var box = $('fixtureView');
    box.innerHTML = '<div class="empty-hint">正在读取服务端小数据集…</div>';
    DB.getFixture().then(function (bundle) {
      var ds = bundle.dataset;
      var planRows = ds.plans.map(function (pl) {
        return '<tr><td>' + pl.id + '</td><td>' + pl.schoolId + '</td><td class="num">' + pl.batch + '</td><td>' + pl.category +
          '</td><td class="num">' + pl.initialQuota + '</td><td>' + (pl.quotaJuniorId || '—') + '</td></tr>';
      }).join('');
      var studentRows = ds.students.map(function (s) {
        return '<tr><td>' + s.id + '</td><td>' + esc(s.name) + '</td><td>' + s.juniorId + '</td><td class="num">' + s.score + '</td></tr>';
      }).join('');
      var expectRows = bundle.expectations.map(function (e) {
        return '<tr><td>' + esc(e.item) + '</td><td>' + esc(e.expected) + '</td></tr>';
      }).join('');
      box.innerHTML =
        '<p class="hint">参数：L=' + bundle.params.L + '，G₁=' + bundle.params.G1 + '，Δ=' + bundle.params.delta + '；2 所初中、4 所高中、16 名考生。</p>' +
        '<h4 style="margin:12px 0 6px;font-size:13px">招生计划</h4>' +
        '<table><thead><tr><th>计划</th><th>高中</th><th class="num">批次</th><th>类别</th><th class="num">名额</th><th>生源初中</th></tr></thead><tbody>' + planRows + '</tbody></table>' +
        '<h4 style="margin:16px 0 6px;font-size:13px">考生</h4>' +
        '<table><thead><tr><th>编号</th><th>姓名</th><th>初中</th><th class="num">总分</th></tr></thead><tbody>' + studentRows + '</tbody></table>' +
        '<h4 style="margin:16px 0 6px;font-size:13px">人工推演预期</h4>' +
        '<table><thead><tr><th>检查项</th><th>人工预期</th></tr></thead><tbody>' + expectRows + '</tbody></table>';
    }).catch(function (e) {
      box.innerHTML = '<div class="empty-hint">读取失败：' + esc(e.message) + '</div>';
    });
  }

  // ---------------- 历史 ----------------
  function renderHistory() {
    var box = $('historyTable');
    DB.getRuns().then(function (runs) {
      if (!runs.length) {
        box.innerHTML = '<div class="empty-hint">暂无运行记录。完整运行一次投档后会在此显示。</div>';
        return;
      }
      box.innerHTML = '<table><thead><tr><th>运行编号</th><th>时间</th><th>授权人</th><th class="num">年度</th><th>参数</th><th>数据版本</th><th class="num">批次</th><th class="num">录取/考生</th><th class="num">完成率</th><th>违规</th><th>操作</th></tr></thead><tbody>' +
        runs.map(function (r) {
          return '<tr><td>' + esc(r.runId) + '</td><td>' + esc(new Date(r.createdAt).toLocaleString()) + '</td><td>' + esc(r.editedBy || '—') +
            '</td><td class="num">' + r.year + '</td><td>L=' + r.params.L + '，G₁=' + r.params.G1 + '，Δ=' + r.params.delta + '</td><td>' + esc(r.dataVersion) +
            '</td><td class="num">' + (r.maxBatch >= 4 ? '完整' : '1–' + r.maxBatch) +
            '</td><td class="num">' + r.admitted + ' / ' + r.studentCount + '</td><td class="num">' + pct(r.completionRate) +
            '</td><td>' + (r.violations ? '<span class="badge err">' + r.violations + '</span>' : '<span class="badge ok">0</span>') +
            '</td><td><button class="btn ghost" data-view-run="' + esc(r.runId) + '">详情</button></td></tr>';
        }).join('') + '</tbody></table>';
    }).catch(function (e) {
      box.innerHTML = '<div class="empty-hint">运行历史读取失败：' + esc(e.message) + '</div>';
    });
  }

  var runDetailState = null;

  function showRunDetail(runId) {
    var panel = $('runDetailPanel');
    var box = $('runDetail');
    panel.hidden = false;
    runDetailState = null;
    box.innerHTML = '<div class="empty-hint">正在加载运行 ' + esc(runId) + ' …</div>';
    DB.getRun(runId).then(function (r) {
      runDetailState = {
        run: r,
        admissionPage: 1, admissionSize: 100,
        logPage: 1, logSize: 100,
        transferPage: 1, transferSize: 50
      };
      renderRunDetail();
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (e) {
      box.innerHTML = '<div class="empty-hint">运行详情读取失败：' + esc(e.message) + '</div>';
    });
  }

  function detailPage(total, size, page) {
    var pages = Math.max(1, Math.ceil(total / size));
    var current = Math.min(Math.max(1, page || 1), pages);
    return { pages: pages, page: current, start: (current - 1) * size, end: Math.min(total, current * size) };
  }

  function detailPager(kind, label, total, size, page) {
    if (!total || total <= size) return '';
    var p = detailPage(total, size, page);
    var options = [50, 100, 200, 500].map(function (n) {
      return '<option value="' + n + '"' + (n === size ? ' selected' : '') + '>' + n + ' 条/页</option>';
    }).join('');
    return '<div class="pager"><div class="pager-info">' + label + '：第 ' + p.page + ' / ' + p.pages +
      ' 页，显示 ' + (p.start + 1) + '–' + p.end + '，共 ' + total + ' 条</div>' +
      '<div class="pager-controls"><select data-detail-size="' + kind + '">' + options + '</select>' +
      '<button class="btn ghost btn-sm" data-detail-page="' + kind + '" data-page="1"' + (p.page <= 1 ? ' disabled' : '') + '>首页</button>' +
      '<button class="btn ghost btn-sm" data-detail-page="' + kind + '" data-page="' + (p.page - 1) + '"' + (p.page <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<button class="btn ghost btn-sm" data-detail-page="' + kind + '" data-page="' + (p.page + 1) + '"' + (p.page >= p.pages ? ' disabled' : '') + '>下一页</button>' +
      '<button class="btn ghost btn-sm" data-detail-page="' + kind + '" data-page="' + p.pages + '"' + (p.page >= p.pages ? ' disabled' : '') + '>末页</button>' +
      '</div></div>';
  }

  function renderRunDetail() {
    var state = runDetailState;
    if (!state) return;
    var r = state.run;
    var box = $('runDetail');
    var admissions = r.admissions || [];
    var logs = r.logs || [];
    var transfers = r.transfers || [];
    var ap = detailPage(admissions.length, state.admissionSize, state.admissionPage);
    var lp = detailPage(logs.length, state.logSize, state.logPage);
    var tp = detailPage(transfers.length, state.transferSize, state.transferPage);
    state.admissionPage = ap.page;
    state.logPage = lp.page;
    state.transferPage = tp.page;

    function catLabel(c) {
      return c === 'self_admission' ? '自主招生' : (c === 'quota_allocation' ? '名额分配' : (c === 'unified' ? '统招' : (c || '—')));
    }

    var admissionRows = admissions.slice(ap.start, ap.end).map(function (a) {
      return '<tr><td class="num">' + a.order + '</td><td>' + esc(a.studentName) + '（' + esc(a.studentId) + '）</td>' +
        '<td class="num">' + a.score + '</td><td class="num">' + a.tieNo + '</td><td class="num">' + a.batch + '</td>' +
        '<td class="num">' + a.prefOrder + '</td><td>' + esc(a.schoolName) + '</td><td>' + esc(a.planId) + '</td>' +
        '<td>' + catLabel(a.category) + '</td></tr>';
    }).join('');

    var transferRows = transfers.slice(tp.start, tp.end).map(function (t) {
      return '<tr><td class="num">' + t.batch + '</td><td>' + esc(t.fromPlanId) + '</td><td>' + esc(t.fromSchoolName || t.fromSchoolId || '—') +
        '</td><td>' + esc(t.toPlanId) + '</td><td>' + esc(t.toSchoolName || t.toSchoolId || '—') + '</td><td class="num">' + t.amount + '</td></tr>';
    }).join('');

    var logRows = logs.slice(lp.start, lp.end).map(function (l) {
      return '<tr><td class="num">' + l.order + '</td><td>' + esc(l.studentId || '—') + '</td><td class="num">' + (l.batch == null ? '—' : l.batch) +
        '</td><td class="num">' + (l.prefOrder == null ? '—' : l.prefOrder) + '</td><td>' + esc(l.planId || '—') +
        (l.schoolName ? '（' + esc(l.schoolName) + '）' : '') + '</td><td>' +
        (l.type === 'admit' ? '<span class="badge ok">录取</span>' : '<span class="badge err">跳过</span>') +
        '</td><td>' + esc(l.reason) + '</td><td class="num">' + l.quotaBefore + ' → ' + l.quotaAfter + '</td></tr>';
    }).join('');

    box.innerHTML = '<div class="page-head" style="margin-bottom:10px"><div><h1>运行 ' + esc(r.runId) + '</h1>' +
      '<p class="lead">' + esc(new Date(r.createdAt).toLocaleString()) + ' · L=' + r.params.L + '，G₁=' + r.params.G1 +
      '，Δ=' + r.params.delta + ' · 数据版本 ' + esc(r.dataVersion) +
      ' · <span class="badge brand">授权人：' + esc(r.editedBy || '—') + '</span>' +
      ' · 录取 ' + r.admittedCount + ' / ' + r.studentCount +
      ' · 违规 ' + r.violations + '</p></div><button class="btn ghost" id="btnCloseRunDetail">收起</button></div>' +
      '<h4 style="margin:6px 0 8px;font-size:13px">录取名单（' + admissions.length + '）</h4>' +
      '<div class="table-wrap" style="max-height:320px;overflow:auto"><table><thead><tr><th class="num">顺序</th><th>考生</th><th class="num">分数</th><th class="num">同分</th><th class="num">批次</th><th class="num">志愿</th><th>学校</th><th>计划</th><th>类别</th></tr></thead><tbody>' +
      (admissionRows || '<tr><td colspan="9">本次运行没有录取记录</td></tr>') + '</tbody></table></div>' +
      detailPager('admission', '录取名单', admissions.length, state.admissionSize, ap.page) +
      '<h4 style="margin:14px 0 8px;font-size:13px">名额结转（' + transfers.length + '）</h4>' +
      '<div class="table-wrap" style="max-height:220px;overflow:auto"><table><thead><tr><th class="num">批次</th><th>来源计划</th><th>来源学校</th><th>转入计划</th><th>转入学校</th><th class="num">名额</th></tr></thead><tbody>' +
      (transferRows || '<tr><td colspan="6">本次运行没有结转记录</td></tr>') + '</tbody></table></div>' +
      detailPager('transfer', '名额结转', transfers.length, state.transferSize, tp.page) +
      '<h4 style="margin:14px 0 8px;font-size:13px">投档日志（' + logs.length + '）</h4>' +
      '<div class="table-wrap" style="max-height:360px;overflow:auto"><table><thead><tr><th class="num">顺序</th><th>考生</th><th class="num">批次</th><th class="num">志愿</th><th>计划（学校）</th><th>动作</th><th>理由</th><th class="num">余额</th></tr></thead><tbody>' +
      (logRows || '<tr><td colspan="8">本次运行没有日志</td></tr>') + '</tbody></table></div>' +
      detailPager('log', '投档日志', logs.length, state.logSize, lp.page);
  }

  // ---------------- 规则说明 ----------------
  function renderAbout() {
    $('aboutContent').innerHTML =
      '<h4>批次与计划</h4>' +
      '<p>第三批为示范性公办高中统招，第四批为非示范公办高中统招；每所高中只在第三或第四批之一设置统招接收计划。第一批仅保留自主招生，第二批为名额分配，且只有第三批招生的高中才设第一、二批。</p>' +
      '<h4>梯度划分</h4>' +
      '<p>第一梯度为总分 ≥ G₁；之后每档以 Δ 递减，最后一档截至最低控制线 L；分数等于梯度线归入较高梯度，低于 L 不参与录取。综合成绩与梯度线都是投档前确定的门槛，学校实际最低录取分由投档结果产生。</p>' +
      '<h4>投档顺序</h4>' +
      '<p>批次 → 梯度（高到低）→ 志愿序号（1..N）→ 总分（降序）→ 同分序号（升序）。同一志愿轮次中，对报考同一计划且尚未录取的合格考生按此顺序录取，直至计划满额；不按考生逐个扫描全部志愿。</p>' +
      '<h4>名额分配</h4>' +
      '<p>名额分配到具体初中，考生只能竞争所属初中获得的名额，不同初中的名额不得互相挤占。名额分配剩余先汇总到高中，再一次性结转到本校第三批统招计划。</p>' +
      '<h4>结转与守恒</h4>' +
      '<p>第一、二批未完成名额只结转一次到本校第三批统招，第三、四批余缺不互转，最终保留为未完成计划。有效计划数 = 初始计划数 + 转入数，且必须保留结转流水。</p>' +
      '<h4>统计口径</h4>' +
      '<p>最低录取分 = 该计划已录取考生总分的最小值；末位考生 = 按实际录取顺序最后录取的人，另行报告其总分、志愿序号与同分序号。无人录取时二者均显示"无"，不使用 0 分代替。</p>' +
      '<h4>简化范围</h4>' +
      '<p>全部考生视为具有公办高中报考资格，不区分户籍、随迁子女、应往届与学籍年限；不设区内外比例；不考虑政策加分与参考科目等级；不模拟退档、放弃录取、报到注册与补录。</p>';
  }

  function renderRuleDrawer() {
    $('ruleDrawerBody').innerHTML =
      '<h4>投档顺序</h4><ul><li>批次：1 自招 → 2 名额分配 → 3 第三批统招 → 4 第四批统招</li>' +
      '<li>梯度：高梯度优先于低梯度</li><li>志愿：同梯度内第 1 志愿优先于第 2 志愿</li>' +
      '<li>分数：同梯度同志愿按总分降序、同分序号升序</li></ul>' +
      '<h4>控制线</h4><ul><li>L 为全市最低控制线，低于 L 不参与录取</li>' +
      '<li>各计划可另设控制线，但不得低于 L</li><li>学校最低录取分由投档结果产生</li></ul>' +
      '<h4>名额与结转</h4><ul><li>名额分配按初中隔离，不可跨校挤占</li>' +
      '<li>第一、二批剩余只结转一次到本校第三批统招</li><li>第三、四批余缺不互转</li></ul>' +
      '<h4>统计口径</h4><ul><li>最低录取分：已录取考生总分最小值</li>' +
      '<li>末位考生：实际录取顺序最后一人，另报总分、志愿序号、同分序号</li><li>无人录取时显示"无"</li></ul>';
  }

  // ---------------- 初始化 ----------------
  function bindEvents() {
    var navs = document.querySelectorAll('.nav-item');
    for (var i = 0; i < navs.length; i++) {
      navs[i].addEventListener('click', function () {
        switchTab(this.getAttribute('data-tab'));
      });
    }

    $('btnHelp').addEventListener('click', function () {
      renderRuleDrawer();
      $('drawerMask').hidden = false;
      $('ruleDrawer').hidden = false;
    });
    $('btnCloseDrawer').addEventListener('click', closeDrawer);
    $('drawerMask').addEventListener('click', closeDrawer);

    $('btnEditAuth').addEventListener('click', function () {
      clearEditAuth();
      ensureEditAuth().catch(function () { /* 用户取消 */ });
    });
    $('btnEditAuthSubmit').addEventListener('click', submitEditAuth);
    $('btnEditAuthCancel').addEventListener('click', rejectEditAuth);
    $('editAuthPassword').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') submitEditAuth();
    });
    $('editAuthName').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') $('editAuthPassword').focus();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('editAuthMask').hidden) rejectEditAuth();
    });

    $('btnLoadSmall').addEventListener('click', function () {
      withEditAuth(function () {
        return DB.getFixture().then(function (bundle) {
          applyDataset(bundle.dataset, '已载入预测试小数据集（L=600，G₁=700，Δ=40）');
          $('paramL').value = bundle.params.L;
          $('paramG1').value = bundle.params.G1;
          $('paramDelta').value = bundle.params.delta;
          renderTierPreview();
          switchTab('test');
        }).catch(function (e) {
          toast('载入小数据集失败：' + e.message, 'err');
        });
      });
    });
    $('btnRunTestsHome').addEventListener('click', function () {
      switchTab('test');
      renderTests();
    });
    $('btnGoGen').addEventListener('click', function () { switchTab('data'); });
    $('btnGoRun').addEventListener('click', function () { switchTab('run'); });

    $('btnGenerate').addEventListener('click', function () {
      withEditAuth(generateData);
    });
    $('btnValidateData').addEventListener('click', function () {
      var ds = currentDataset();
      if (!ds) { toast('请先载入或生成数据', 'err'); return; }
      var report = DB.validate(ds);
      renderValidation(report);
      toast(report.ok ? '数据校验通过' : '数据校验未通过', report.ok ? 'ok' : 'err');
    });
    $('btnExportData').addEventListener('click', function () {
      var ds = currentDataset();
      if (!ds) { toast('没有可导出的数据', 'err'); return; }
      var a = document.createElement('a');
      a.href = '/api/dataset/export.xlsx';
      a.download = 'admission-data-' + DB.dataVersion(ds) + '.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast('正在导出 Excel…', 'ok');
    });
    $('btnImportData').addEventListener('click', function () {
      ensureEditAuth().then(function () {
        $('fileImport').click();
      }).catch(function () { /* 用户取消 */ });
    });
    $('fileImport').addEventListener('change', function () {
      var file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      ensureEditAuth().then(function () {
        return DB.importExcel(file);
      }).then(function (summary) {
        return DB.getDataset().then(function (ds) {
          applyDataset(ds, 'Excel 导入成功：' + summary.studentCount + ' 名考生、'
            + summary.planCount + ' 条计划（操作人 ' + summary.operator + '）', { skipSave: true });
          var report = DB.validate(ds);
          renderValidation(report);
        });
      }).catch(function (e) {
        if (e && e.message === 'cancel') return;
        if (e && e.status === 401) clearEditAuth();
        toast('导入失败：' + e.message, 'err');
      });
    });

    var subs = document.querySelectorAll('#dataSubTabs .sub');
    for (var k = 0; k < subs.length; k++) {
      subs[k].addEventListener('click', function () {
        for (var m = 0; m < subs.length; m++) subs[m].classList.remove('active');
        this.classList.add('active');
        App.sub = this.getAttribute('data-sub');
        editState = null;
        renderDataTable();
        renderEditFields();
      });
    }

    $('dataTable').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      var sub = btn.getAttribute('data-edit-sub') || btn.getAttribute('data-del-sub');
      var kind = btn.getAttribute('data-edit-kind') || btn.getAttribute('data-del-kind') || '';
      var index = Number(btn.getAttribute('data-edit-index') || btn.getAttribute('data-del-index'));
      var remove = !!btn.getAttribute('data-del-sub');
      withEditAuth(function () {
        editState = { sub: sub, kind: kind, index: index, isNew: false };
        renderEditFields();
        if (remove) deleteRecord();
      });
    });

    $('historyTable').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-view-run]') : null;
      if (btn) showRunDetail(btn.getAttribute('data-view-run'));
    });
    $('runDetail').addEventListener('click', function (e) {
      var pageBtn = e.target.closest ? e.target.closest('[data-detail-page]') : null;
      if (pageBtn && runDetailState) {
        var kind = pageBtn.getAttribute('data-detail-page');
        var page = Number(pageBtn.getAttribute('data-page'));
        if (kind === 'admission') runDetailState.admissionPage = page;
        else if (kind === 'log') runDetailState.logPage = page;
        else if (kind === 'transfer') runDetailState.transferPage = page;
        renderRunDetail();
        return;
      }
      if (e.target.closest && e.target.closest('#btnCloseRunDetail')) {
        $('runDetailPanel').hidden = true;
      }
    });
    $('runDetail').addEventListener('change', function (e) {
      var select = e.target.closest ? e.target.closest('[data-detail-size]') : null;
      if (!select || !runDetailState) return;
      var kind = select.getAttribute('data-detail-size');
      var size = Number(select.value);
      if (kind === 'admission') { runDetailState.admissionSize = size; runDetailState.admissionPage = 1; }
      else if (kind === 'log') { runDetailState.logSize = size; runDetailState.logPage = 1; }
      else if (kind === 'transfer') { runDetailState.transferSize = size; runDetailState.transferPage = 1; }
      renderRunDetail();
    });
    $('btnNewRecord').addEventListener('click', function () {
      withEditAuth(function () {
        editState = { sub: App.sub, kind: App.sub === 'school' ? 'senior' : '', index: -1, isNew: true };
        renderEditFields();
      });
    });
    $('btnSaveRecord').addEventListener('click', function () {
      withEditAuth(saveRecord);
    });
    $('btnDeleteRecord').addEventListener('click', function () {
      withEditAuth(deleteRecord);
    });

    ['paramYear', 'paramL', 'paramG1', 'paramDelta'].forEach(function (id) {
      $(id).addEventListener('input', renderTierPreview);
    });
    $('btnPresetLandmark').addEventListener('click', function () {
      $('paramL').value = 492;
      $('paramG1').value = 712;
      $('paramDelta').value = 40;
      renderTierPreview();
      toast('已填入广州 2026 参考值：L=492，G₁=712，Δ=40');
    });

    $('btnValidateRun').addEventListener('click', function () {
      var ds = currentDataset();
      if (!ds) { toast('请先载入数据', 'err'); return; }
      var report = DB.validate(ds);
      renderValidation(report);
      toast(report.ok ? '运行前校验通过' : '运行前校验未通过', report.ok ? 'ok' : 'err');
    });
    $('btnRunAll').addEventListener('click', function () { runEngine(4); });
    $('btnRunBatch').addEventListener('click', function () {
      if (!App.result) { runEngine(1); return; }
      if (App.batchProgress >= 4) { toast('四个批次已全部执行，可完整运行或重置本次运行'); return; }
      runEngine(Math.min(4, App.batchProgress + 1));
    });
    $('btnResetRun').addEventListener('click', function () {
      App.result = null;
      App.batchProgress = 0;
      renderRunPanel();
      renderStats();
      toast('已重置本次运行（数据集未改动）');
    });

    $('btnQuery').addEventListener('click', renderQuery);
    $('queryMode').addEventListener('change', renderQuery);
    $('queryKey').addEventListener('keydown', function (e) { if (e.key === 'Enter') renderQuery(); });

    $('statsRunSelect').addEventListener('change', function () {
      var id = this.value;
      for (var n = 0; n < App.sessionResults.length; n++) {
        if (App.sessionResults[n].runId === id) {
          App.result = App.sessionResults[n];
          App.statsRunId = id;
          App.batchProgress = App.result.maxBatch;
          renderStats();
          renderRunPanel();
          return;
        }
      }
    });
    $('btnExportStats').addEventListener('click', exportStatsCsv);
    $('btnExportAdmissions').addEventListener('click', exportAdmissionsCsv);

    $('btnCaseOne').addEventListener('click', runCaseOne);
    $('btnCaseTwo').addEventListener('click', runCaseTwo);

    $('btnRunAllTests').addEventListener('click', renderTests);
    $('btnShowFixture').addEventListener('click', renderFixture);
  }

  function closeDrawer() {
    $('drawerMask').hidden = true;
    $('ruleDrawer').hidden = true;
  }

  function init() {
    bindEvents();
    updateEditAuthState();
    renderAbout();
    renderTierPreview();
    renderEditFields();
    DB.getDataset().then(function (ds) {
      App.dataset = ds;
      DB.setCache(ds);
      refreshDatasetViews();
      renderHistory();
    }).catch(function (e) {
      App.dataset = null;
      refreshDatasetViews();
      $('dataStatus').textContent = '后端未连接';
      $('dataStatus').classList.add('warn');
      toast('无法连接后端：' + e.message, 'err');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.App = App;
})();
