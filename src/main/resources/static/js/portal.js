(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  async function api(url, options) {
    const init = Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {});
    const response = await fetch(url, init);
    let data = null;
    try {
      data = await response.json();
    } catch (ignore) {
      data = {};
    }
    if (!response.ok) {
      throw new Error((data && data.message) || ('请求失败（' + response.status + '）'));
    }
    return data;
  }

  function setError(element, message) {
    element.textContent = message || '';
  }

  function fillSchools(selects, schools) {
    selects.forEach((select) => {
      select.textContent = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = '请选择所属初中';
      select.appendChild(placeholder);
      schools.forEach((school) => {
        const option = document.createElement('option');
        option.value = school.id;
        option.textContent = school.name;
        select.appendChild(option);
      });
    });
  }

  function showMode(mode) {
    const isStudent = mode === 'student';
    $('studentLoginPanel').hidden = !isStudent;
    $('studentRegisterPanel').hidden = true;
    $('adminLoginPanel').hidden = isStudent;
    $('tabStudent').classList.toggle('active', isStudent);
    $('tabAdmin').classList.toggle('active', !isStudent);
  }

  function showRegister(show) {
    $('studentLoginPanel').hidden = show;
    $('studentRegisterPanel').hidden = !show;
    $('tabStudent').classList.add('active');
    $('tabAdmin').classList.remove('active');
  }

  async function loadSchools() {
    try {
      const schools = await api('/api/portal/schools');
      fillSchools([$('loginSchool'), $('regSchool')], schools);
    } catch (error) {
      fillSchools([$('loginSchool'), $('regSchool')], []);
      setError($('loginError'), '初中列表加载失败：' + error.message);
      setError($('regError'), '初中列表加载失败：' + error.message);
    }
  }

  $('tabStudent').addEventListener('click', () => showMode('student'));
  $('tabAdmin').addEventListener('click', () => showMode('admin'));
  $('btnShowRegister').addEventListener('click', () => showRegister(true));
  $('btnShowLogin').addEventListener('click', () => showRegister(false));

  $('btnStudentLogin').addEventListener('click', async () => {
    setError($('loginError'), '');
    const button = $('btnStudentLogin');
    button.disabled = true;
    try {
      const result = await api('/api/student/login', {
        method: 'POST',
        body: JSON.stringify({
          juniorSchoolId: $('loginSchool').value,
          name: $('loginName').value.trim(),
          password: $('loginPassword').value
        })
      });
      sessionStorage.setItem('studentToken', result.token);
      sessionStorage.setItem('studentName', result.student.name);
      sessionStorage.setItem('studentNo', result.student.studentNo);
      location.href = '/student.html';
    } catch (error) {
      setError($('loginError'), error.message);
    } finally {
      button.disabled = false;
    }
  });

  $('btnRegister').addEventListener('click', async () => {
    setError($('regError'), '');
    $('regOk').textContent = '';
    const button = $('btnRegister');
    button.disabled = true;
    try {
      const result = await api('/api/student/register', {
        method: 'POST',
        body: JSON.stringify({
          studentNo: $('regStudentNo').value.trim(),
          name: $('regName').value.trim(),
          password: $('regPassword').value,
          juniorSchoolId: $('regSchool').value
        })
      });
      $('regOk').textContent = result.message || '注册成功，请登录';
      $('loginSchool').value = $('regSchool').value;
      $('loginName').value = $('regName').value.trim();
      $('loginPassword').value = '';
      setTimeout(() => showRegister(false), 500);
    } catch (error) {
      setError($('regError'), error.message);
    } finally {
      button.disabled = false;
    }
  });

  $('btnAdminLogin').addEventListener('click', async () => {
    setError($('adminError'), '');
    const button = $('btnAdminLogin');
    button.disabled = true;
    try {
      await api('/api/portal/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          username: $('adminUser').value.trim(),
          password: $('adminPassword').value
        })
      });
      sessionStorage.setItem('adminAuth', '1');
      location.href = '/admin.html';
    } catch (error) {
      setError($('adminError'), error.message);
    } finally {
      button.disabled = false;
    }
  });

  ['loginName', 'loginPassword'].forEach((id) => {
    $(id).addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        $('btnStudentLogin').click();
      }
    });
  });
  ['regStudentNo', 'regName', 'regPassword'].forEach((id) => {
    $(id).addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        $('btnRegister').click();
      }
    });
  });
  $('adminPassword').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      $('btnAdminLogin').click();
    }
  });

  loadSchools();
})();
