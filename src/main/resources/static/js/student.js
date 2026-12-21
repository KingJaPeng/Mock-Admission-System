(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const token = sessionStorage.getItem('studentToken');

  if (!token) {
    location.replace('/');
    return;
  }

  const CATEGORY_LABEL = {
    self_admission: '自主招生',
    quota_allocation: '名额分配',
    unified: '统招'
  };

  let context = null;

  async function api(url, options) {
    const init = Object.assign({}, options || {});
    init.headers = Object.assign({ 'X-Student-Token': token }, init.headers || {});
    if (init.body) {
      init.headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(url, init);
    let data = null;
    try {
      data = await response.json();
    } catch (ignore) {
      data = {};
    }
    if (response.status === 401) {
      sessionStorage.removeItem('studentToken');
      location.replace('/');
      throw new Error((data && data.message) || '登录已过期');
    }
    if (!response.ok) {
      throw new Error((data && data.message) || ('请求失败（' + response.status + '）'));
    }
    return data;
  }

  function toast(message, isError) {
    const existing = document.querySelector('.toast');
    if (existing) {
      existing.remove();
    }
    const box = document.createElement('div');
    box.className = 'toast' + (isError ? ' error' : '');
    box.textContent = message;
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 3200);
  }

  function switchView(view) {
    const isReport = view === 'report';
    $('viewReport').hidden = !isReport;
    $('viewQuery').hidden = isReport;
    $('tabReport').classList.toggle('active', isReport);
    $('tabQuery').classList.toggle('active', !isReport);
    if (!isReport) {
      loadResult();
      loadPreferences();
    }
  }

  function renderIdentity() {
    const student = context.student;
    $('studentIdentity').innerHTML = '<strong>' + escapeHtml(student.name) + '</strong> · 学号 '
      + escapeHtml(student.studentNo) + ' · ' + escapeHtml(student.juniorSchoolName || student.juniorSchoolId);
  }

  function renderScore(score, tieNo) {
    if (score === null || score === undefined) {
      $('scoreValue').innerHTML = '--<small>尚未查看</small>';
      $('scoreCaption').textContent = '先点击“查看分数”，系统会到数据库查询你的分数；若没有则随机生成。';
      return;
    }
    $('scoreValue').innerHTML = escapeHtml(String(score))
      + '<small>同分序号 ' + escapeHtml(String(tieNo === null || tieNo === undefined ? '-' : tieNo)) + '</small>';
    $('scoreCaption').textContent = '该分数已保存到数据库，填报志愿与投档排序均以它为准。';
  }

  function renderBatches() {
    const grid = $('batchGrid');
    grid.textContent = '';
    const prefMap = {};
    (context.preferences || []).forEach((pref) => {
      prefMap[pref.batch + '|' + pref.order] = pref.planId;
    });

    context.batches.forEach((batch) => {
      const card = document.createElement('article');
      card.className = 'batch-card';

      const title = document.createElement('h3');
      title.textContent = batch.label;
      card.appendChild(title);

      const sub = document.createElement('p');
      sub.className = 'batch-sub';
      sub.textContent = '最多可填 ' + batch.maxPref + ' 个志愿，按志愿序号依次检索。';
      card.appendChild(sub);

      if (!batch.plans.length) {
        const empty = document.createElement('p');
        empty.className = 'batch-empty';
        empty.textContent = batch.batch === 1
          ? '你暂无自主招生资格，本批次不可填报。'
          : (batch.batch === 2 ? '本校暂无名额分配计划，本批次不可填报。' : '暂无可用招生计划。');
        card.appendChild(empty);
        grid.appendChild(card);
        return;
      }

      for (let order = 1; order <= batch.maxPref; order++) {
        const row = document.createElement('div');
        row.className = 'pref-row';

        const label = document.createElement('label');
        label.textContent = '第 ' + order + ' 志愿';
        row.appendChild(label);

        const select = document.createElement('select');
        select.dataset.batch = String(batch.batch);
        select.dataset.order = String(order);

        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = '不填报';
        select.appendChild(placeholder);

        batch.plans.forEach((plan) => {
          const option = document.createElement('option');
          option.value = plan.planId;
          option.textContent = plan.schoolName + '（控制线 ' + plan.controlLine + '）';
          select.appendChild(option);
        });

        const saved = prefMap[batch.batch + '|' + order];
        if (saved) {
          select.value = saved;
        }
        row.appendChild(select);
        card.appendChild(row);
      }

      grid.appendChild(card);
    });
  }

  async function loadContext() {
    context = await api('/api/student/context');
    renderIdentity();
    renderScore(context.score, context.tieNo);
    renderBatches();
  }

  async function checkScore() {
    const button = $('btnCheckScore');
    button.disabled = true;
    try {
      const result = await api('/api/student/score', { method: 'POST' });
      renderScore(result.score, result.tieNo);
      toast(result.generated ? '已为你生成分数并写入数据库' : '已从数据库读取你的分数');
    } catch (error) {
      toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  function collectPreferences() {
    const selects = Array.from(document.querySelectorAll('#batchGrid select'));
    const seen = new Set();
    const preferences = [];
    for (const select of selects) {
      const planId = select.value;
      if (!planId) {
        continue;
      }
      if (seen.has(planId)) {
        throw new Error('同一所学校（计划）不能重复填报，请检查后再保存');
      }
      seen.add(planId);
      preferences.push({
        batch: Number(select.dataset.batch),
        order: Number(select.dataset.order),
        planId: planId
      });
    }
    if (!preferences.length) {
      throw new Error('请至少填写一个志愿');
    }
    return preferences;
  }

  async function savePreferences(event) {
    event.preventDefault();
    const message = $('saveMessage');
    message.className = 'save-message';
    message.textContent = '';
    let preferences;
    try {
      preferences = collectPreferences();
    } catch (error) {
      message.classList.add('error');
      message.textContent = error.message;
      return;
    }
    const button = $('btnSavePref');
    button.disabled = true;
    try {
      await api('/api/student/preferences', {
        method: 'POST',
        body: JSON.stringify({ preferences: preferences })
      });
      message.textContent = '志愿已保存，共 ' + preferences.length + ' 个';
      await loadContext();
    } catch (error) {
      message.classList.add('error');
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  function formatTime(value) {
    if (!value) {
      return '-';
    }
    const text = String(value);
    if (text.length >= 19 && text.charAt(10) === 'T') {
      return text.slice(0, 10) + ' ' + text.slice(11, 16);
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return String(value);
    }
    const pad = (n) => (n < 10 ? '0' + n : String(n));
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
      + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  async function loadResult() {
    const box = $('resultBox');
    try {
      const result = await api('/api/student/result');
      box.textContent = '';
      const banner = document.createElement('div');
      banner.className = 'result-banner' + (result.admitted ? '' : ' not-admitted');

      const title = document.createElement('h3');
      if (!result.hasRun) {
        title.textContent = '暂无投档结果';
      } else if (result.admitted) {
        title.textContent = '已被 ' + result.schoolName + ' 录取';
      } else {
        title.textContent = '最近一次投档未录取';
      }
      banner.appendChild(title);

      const desc = document.createElement('p');
      if (!result.hasRun) {
        desc.textContent = '管理员尚未运行投档模拟，请稍后再来查询。';
      } else if (result.admitted) {
        desc.textContent = '批次：第 ' + result.batch + ' 批 · 志愿序号：第 ' + result.prefOrder
          + ' 志愿 · 投档分：' + result.score + '（同分序号 ' + result.tieNo + '）';
      } else {
        desc.textContent = result.message || '最近一次投档未录取';
      }
      banner.appendChild(desc);

      if (result.hasRun) {
        const grid = document.createElement('div');
        grid.className = 'result-grid';
        if (result.admitted) {
          grid.appendChild(infoCell('录取学校', result.schoolName));
          grid.appendChild(infoCell('计划类别', CATEGORY_LABEL[result.category] || result.category || '-'));
          grid.appendChild(infoCell('计划控制线', result.controlLine === null || result.controlLine === undefined
            ? '-' : String(result.controlLine)));
          grid.appendChild(infoCell('投档顺序', String(result.placementOrder)));
        }
        grid.appendChild(infoCell('投档运行时间', formatTime(result.runCreatedAt)));
        banner.appendChild(grid);
      }

      box.appendChild(banner);
    } catch (error) {
      box.innerHTML = '';
      const hint = document.createElement('p');
      hint.className = 'empty-hint';
      hint.textContent = '录取结果查询失败：' + error.message;
      box.appendChild(hint);
    }
  }

  function infoCell(label, value) {
    const cell = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = value;
    cell.appendChild(document.createTextNode(label));
    cell.appendChild(strong);
    return cell;
  }

  async function loadPreferences() {
    const box = $('prefBox');
    try {
      const preferences = await api('/api/student/preferences');
      box.textContent = '';
      if (!preferences.length) {
        const hint = document.createElement('p');
        hint.className = 'empty-hint';
        hint.textContent = '你还没有填报志愿，请到“填报志愿”页面填写并保存。';
        box.appendChild(hint);
        return;
      }
      const table = document.createElement('table');
      table.className = 'pref-table';
      const head = document.createElement('thead');
      const headRow = document.createElement('tr');
      ['批次', '志愿序号', '学校', '计划类别', '控制线'].forEach((text) => {
        const th = document.createElement('th');
        th.textContent = text;
        headRow.appendChild(th);
      });
      head.appendChild(headRow);
      table.appendChild(head);

      const body = document.createElement('tbody');
      preferences.forEach((pref) => {
        const row = document.createElement('tr');
        [pref.batch + ' 批', '第 ' + pref.order + ' 志愿', pref.schoolName,
          CATEGORY_LABEL[pref.category] || pref.category, String(pref.controlLine)].forEach((text) => {
          const cell = document.createElement('td');
          cell.textContent = text;
          row.appendChild(cell);
        });
        body.appendChild(row);
      });
      table.appendChild(body);
      box.appendChild(table);
    } catch (error) {
      box.innerHTML = '';
      const hint = document.createElement('p');
      hint.className = 'empty-hint';
      hint.textContent = '志愿加载失败：' + error.message;
      box.appendChild(hint);
    }
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  $('tabReport').addEventListener('click', () => switchView('report'));
  $('tabQuery').addEventListener('click', () => switchView('query'));
  $('btnCheckScore').addEventListener('click', checkScore);
  $('prefForm').addEventListener('submit', savePreferences);
  $('btnRefreshResult').addEventListener('click', loadResult);
  $('btnRefreshPref').addEventListener('click', loadPreferences);
  $('btnLogout').addEventListener('click', () => {
    sessionStorage.removeItem('studentToken');
    location.href = '/';
  });

  loadContext().catch((error) => {
    toast('页面初始化失败：' + error.message, true);
    $('batchGrid').innerHTML = '';
    const hint = document.createElement('p');
    hint.className = 'empty-hint';
    hint.textContent = '招生计划加载失败：' + error.message;
    $('batchGrid').appendChild(hint);
  });
})();
