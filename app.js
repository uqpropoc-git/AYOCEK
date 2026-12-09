/**
 * AYO-CEK Frontend Controller (GitHub Pages -> Google Apps Script API)
 * Termasuk Session Timeout 10 Menit, RBAC UI, Chart.js & Animasi Kontekstual
 */

const SESSION_DURATION_MS = 10 * 60 * 1000; // 10 menit sesuai PRD

const state = {
  apiUrl: localStorage.getItem('ayo_cek_gas_url') || '',
  token: sessionStorage.getItem('ayo_cek_token') || '',
  user: JSON.parse(sessionStorage.getItem('ayo_cek_user') || 'null'),
  expiresAt: Number(sessionStorage.getItem('ayo_cek_expires_at') || '0'),
  currentView: 'dashboard',
  parameters: [],
  currentBatchId: null,
  donutChart: null,
  barChart: null,
  timerInterval: null
};

// ==========================================
// API CLIENT & SESSION GUARD (10 MENIT)
// ==========================================
async function callApi(action, payload = {}, isUserActivity = true) {
  if (!state.apiUrl) throw new Error('URL Web App Google Apps Script belum diatur.');

  const body = Object.assign({
    action: action,
    token: state.token,
    isUserActivity: isUserActivity
  }, payload);

  const res = await fetch(state.apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body)
  });

  const data = await res.json();
  if (!data.ok) {
    if (data.unauthorized) {
      forceSessionExpired(data.error || 'Sesi berakhir otomatis setelah 10 menit tidak aktif.');
    }
    throw new Error(data.error || 'Permintaan gagal diproses.');
  }

  if (data.expiresAt) {
    state.expiresAt = new Date(data.expiresAt).getTime();
    sessionStorage.setItem('ayo_cek_expires_at', String(state.expiresAt));
  }

  return data;
}

function forceSessionExpired(message) {
  clearSessionLocal();
  showLoginView(message);
}

function clearSessionLocal() {
  state.token = '';
  state.user = null;
  state.expiresAt = 0;
  sessionStorage.removeItem('ayo_cek_token');
  sessionStorage.removeItem('ayo_cek_user');
  sessionStorage.removeItem('ayo_cek_expires_at');
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

function startSessionCountdown() {
  if (state.timerInterval) clearInterval(state.timerInterval);
  if (!state.expiresAt) {
    state.expiresAt = Date.now() + SESSION_DURATION_MS;
  }

  state.timerInterval = setInterval(() => {
    const remainingMs = state.expiresAt - Date.now();
    if (remainingMs <= 0) {
      forceSessionExpired('Sesi berakhir otomatis setelah 10 menit tanpa aktivitas.');
      return;
    }
    const totalSec = Math.floor(remainingMs / 1000);
    const min = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const sec = String(totalSec % 60).padStart(2, '0');
    const el = document.getElementById('sessionTimerDisplay');
    if (el) el.textContent = `Sesi aktif: ${min}:${sec}`;
  }, 1000);
}

// ==========================================
// AUTH & NAVIGATION
// ==========================================
function showLoginView(errorMsg = '') {
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('loginView').classList.remove('hidden');
  document.getElementById('gasUrlInput').value = state.apiUrl;
  const errBox = document.getElementById('loginError');
  if (errorMsg) {
    errBox.textContent = errorMsg;
    errBox.classList.remove('hidden');
  } else {
    errBox.classList.add('hidden');
  }
}

async function showAppShell() {
  document.getElementById('loginView').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  document.getElementById('sidebarUserName').textContent = state.user.display_name || state.user.username;
  document.getElementById('sidebarUserRole').textContent = `Role: ${state.user.role}`;

  const isAdmin = String(state.user.role).toLowerCase() === 'admin';
  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', !isAdmin);
  });

  startSessionCountdown();
  await loadParametersDropdown();
  updateContextualVisual('');
  switchView('dashboard');
}

function switchView(viewName) {
  state.currentView = viewName;
  document.querySelectorAll('.view-section').forEach(sec => sec.classList.add('hidden'));
  const targetSec = document.getElementById(`view-${viewName}`);
  if (targetSec) targetSec.classList.remove('hidden');

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  const titles = {
    dashboard: ['Dashboard', 'Ringkasan Evaluasi Medical Check-Up Karyawan'],
    employees: ['Data Karyawan', 'Daftar Karyawan & Riwayat Pemeriksaan'],
    results: ['Hasil MCU', 'Pencarian & Klasifikasi Hasil Parameter MCU'],
    upload: ['Upload MCU', 'Unggah File Excel (.xlsx), Pratinjau & Impor ke Drive'],
    parameters: ['Master Parameter', 'Kelola Kelompok, Satuan & Aturan Rujukan'],
    users: ['Manajemen User', 'Kelola Akun Pengguna & Hak Akses'],
    audit: ['Audit Log', 'Jejak Aktivitas Sistem & Keamanan'],
    settings: ['Pengaturan', 'Keamanan Akun & Kata Sandi']
  };

  const info = titles[viewName] || ['AYO-CEK', ''];
  document.getElementById('pageTitle').textContent = info[0];
  document.getElementById('pageSubtitle').textContent = info[1];

  // Tutup drawer di mobile
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebarOverlay').classList.add('hidden');

  if (viewName === 'dashboard') refreshDashboard();
  if (viewName === 'results') refreshResultsTable();
  if (viewName === 'employees') refreshEmployeesTable();
  if (viewName === 'parameters') refreshParametersTable();
  if (viewName === 'users') refreshUsersTable();
  if (viewName === 'audit') refreshAuditTable();
}

function getActiveFilters() {
  return {
    employeeQuery: document.getElementById('filterEmployee').value.trim(),
    year: document.getElementById('filterYear').value,
    date: document.getElementById('filterDate').value,
    dayOfWeek: document.getElementById('filterDay').value,
    groupName: document.getElementById('filterGroup').value,
    status: document.getElementById('filterStatus').value
  };
}

// ==========================================
// ANIMASI KONTEKSTUAL KELOMPOK PEMERIKSAAN (FR-13)
// ==========================================
function updateContextualVisual(groupName) {
  const g = String(groupName || '').toUpperCase();
  const container = document.getElementById('contextualSvgContainer');
  const label = document.getElementById('contextualLabel');

  let svg = '';
  let desc = 'Menampilkan seluruh kelompok pemeriksaan MCU';

  if (g.includes('HEMATOLOGI') || g.includes('LEUKOSIT') || g.includes('KIMIA') || g.includes('ASAM URAT') || g.includes('TG HDL')) {
    desc = `Kelompok ${groupName}: Panel Darah & Kimia Klinik`;
    svg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B5D47" stroke-width="2">
      <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/>
      <path d="M7 15h10" stroke="#DC2626"/>
    </svg>`;
  } else if (g.includes('URINALISA')) {
    desc = `Kelompok ${groupName}: Pemeriksaan Urin`;
    svg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B5D47" stroke-width="2">
      <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" fill="#D97706" fill-opacity="0.25"/>
    </svg>`;
  } else if (g.includes('SPIROMETRI') || g.includes('THORAX') || g.includes('RONTGEN')) {
    desc = `Kelompok ${groupName}: Fungsi Pernapasan & Thorax`;
    svg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B5D47" stroke-width="2">
      <path d="M12 3v9M12 12c-4 0-7 2.5-7 7v2h5v-4M12 12c4 0 7 2.5 7 7v2h-5v-4"/>
    </svg>`;
  } else if (g.includes('EKG')) {
    desc = `Kelompok ${groupName}: Elektrokardiografi / Jantung`;
    svg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#DC2626" stroke-width="2">
      <polyline points="2 12 6 12 9 5 13 19 16 12 22 12"/>
    </svg>`;
  } else if (g) {
    desc = `Kelompok Pemeriksaan: ${groupName}`;
    svg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B5D47" stroke-width="2">
      <circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>
    </svg>`;
  } else {
    svg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B5D47" stroke-width="2">
      <rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 10h8M8 14h5"/>
    </svg>`;
  }

  container.innerHTML = svg;
  container.classList.remove('anim-pulse');
  void container.offsetWidth; // trigger reflow
  container.classList.add('anim-pulse');
  label.textContent = desc;
}

// ==========================================
// DASHBOARD & CHARTS
// ==========================================
async function refreshDashboard() {
  try {
    const res = await callApi('dashboard.summary', { filters: getActiveFilters() });
    const kpi = res.kpi || {};
    document.getElementById('kpiEmployees').textContent = kpi.totalEmployees ?? 0;
    document.getElementById('kpiExams').textContent = kpi.totalExaminations ?? 0;
    document.getElementById('kpiNormal').textContent = kpi.normalCount ?? 0;
    document.getElementById('kpiAbnormal').textContent = kpi.abnormalCount ?? 0;
    document.getElementById('kpiReview').textContent = kpi.reviewCount ?? 0;

    renderCharts(kpi, res.topFindings || []);
    renderRecentBatches(res.recentBatches || []);
  } catch (err) {
    console.error(err);
  }
}

function renderCharts(kpi, topFindings) {
  const donutCtx = document.getElementById('statusDonutChart').getContext('2d');
  if (state.donutChart) state.donutChart.destroy();
  state.donutChart = new Chart(donutCtx, {
    type: 'doughnut',
    data: {
      labels: ['Normal', 'Di Luar Rujukan', 'Perlu Review', 'Tidak Dilaporkan'],
      datasets: [{
        data: [kpi.normalCount || 0, kpi.abnormalCount || 0, kpi.reviewCount || 0, kpi.notReportedCount || 0],
        backgroundColor: ['#15803D', '#DC2626', '#D97706', '#94A3B8']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
  });

  const barCtx = document.getElementById('topFindingsBarChart').getContext('2d');
  if (state.barChart) state.barChart.destroy();
  state.barChart = new Chart(barCtx, {
    type: 'bar',
    data: {
      labels: topFindings.map(f => f.label),
      datasets: [{
        label: 'Jumlah Temuan di Luar Rujukan',
        data: topFindings.map(f => f.count),
        backgroundColor: '#0B5D47',
        borderRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: 'y',
      plugins: { legend: { display: false } }
    }
  });
}

function renderRecentBatches(batches) {
  const tbody = document.getElementById('recentBatchesBody');
  if (!batches.length) {
    tbody.innerHTML = '<tr><td colspan="7">Belum ada riwayat unggahan.</td></tr>';
    return;
  }
  tbody.innerHTML = batches.map(b => `
    <tr>
      <td><code>${b.batch_id}</code></td>
      <td>${b.file_name}</td>
      <td>${b.year_folder}</td>
      <td>${b.uploaded_by}</td>
      <td>${String(b.uploaded_at || '').slice(0, 16).replace('T', ' ')}</td>
      <td><span class="status-badge st-NORMAL">${b.process_status}</span></td>
      <td>${b.accepted_rows ?? 0}</td>
    </tr>
  `).join('');
}

// ==========================================
// HASIL MCU, KARYAWAN & MODAL DETAIL
// ==========================================
function formatStatusBadge(status) {
  const map = {
    NORMAL: 'Normal',
    ABNORMAL_LOW: 'Rendah (Luar Rujukan)',
    ABNORMAL_HIGH: 'Tinggi (Luar Rujukan)',
    ABNORMAL_CATEGORY: 'Kategori Luar Rujukan',
    REVIEW: 'Perlu Review',
    NOT_REPORTED: 'Tidak Dilaporkan'
  };
  return `<span class="status-badge st-${status}">${map[status] || status}</span>`;
}

async function refreshResultsTable() {
  const res = await callApi('mcu.search', { filters: getActiveFilters(), page: 1, pageSize: 100 });
  document.getElementById('resultsCountBadge').textContent = `${res.total} hasil`;
  const tbody = document.getElementById('mcuResultsBody');
  if (!res.results.length) {
    tbody.innerHTML = '<tr><td colspan="8">Tidak ada data hasil MCU yang sesuai filter.</td></tr>';
    return;
  }
  tbody.innerHTML = res.results.map(r => `
    <tr>
      <td>${r.examination_date}<br><small>${r.examination_day}</small></td>
      <td><a href="#" onclick="openEmployeeDetail('${r.employee_id}');return false;"><strong>${r.employee_name}</strong></a><br><small>${r.employee_number || '-'}</small></td>
      <td>${r.group_name}</td>
      <td>${r.parameter_name}</td>
      <td><strong>${r.raw_value}</strong> ${r.unit}</td>
      <td>${r.reference_snapshot || '-'}</td>
      <td>${formatStatusBadge(r.status)}</td>
      <td><small>${r.review_note || '-'}</small></td>
    </tr>
  `).join('');
}

async function refreshEmployeesTable() {
  const q = document.getElementById('empSearchInput').value.trim();
  const res = await callApi('employees.list', { query: q });
  const tbody = document.getElementById('employeesTableBody');
  if (!res.employees.length) {
    tbody.innerHTML = '<tr><td colspan="5">Belum ada data karyawan.</td></tr>';
    return;
  }
  tbody.innerHTML = res.employees.map(e => `
    <tr>
      <td>${e.employee_number || '-'}</td>
      <td><strong>${e.employee_name}</strong></td>
      <td>${e.department || '-'}</td>
      <td>${e.gender || '-'}</td>
      <td><button class="btn btn-outline" onclick="openEmployeeDetail('${e.employee_id}')">Lihat Detail MCU</button></td>
    </tr>
  `).join('');
}

async function openEmployeeDetail(employeeId) {
  const year = document.getElementById('filterYear').value;
  const res = await callApi('mcu.detail', { employeeId, year });
  const emp = res.employee || {};
  document.getElementById('detailModalTitle').textContent = `Detail MCU: ${emp.employee_name || employeeId} (${emp.employee_number || '-'})`;
  document.getElementById('detailDisclaimerBox').textContent = res.disclaimer;

  const grouped = res.groupedResults || {};
  const groups = Object.keys(grouped);
  const body = document.getElementById('detailGroupedBody');

  if (!groups.length) {
    body.innerHTML = '<p>Belum ada hasil pemeriksaan tercatat untuk karyawan ini.</p>';
  } else {
    body.innerHTML = groups.map(gName => {
      const items = grouped[gName];
      const rowsHtml = items.map(it => `
        <tr>
          <td>${it.examination_date}</td>
          <td>${it.parameter_name}</td>
          <td><strong>${it.raw_value}</strong> ${it.unit}</td>
          <td>${it.reference_snapshot || '-'}</td>
          <td>${formatStatusBadge(it.status)}</td>
          <td><small>${it.source_file || '-'} (baris ${it.source_row || '-'})</small></td>
        </tr>
      `).join('');
      return `
        <div class="sub-card">
          <h4>Kelompok: ${gName}</h4>
          <div class="table-responsive">
            <table class="data-table">
              <thead><tr><th>Tanggal</th><th>Parameter</th><th>Hasil</th><th>Rujukan Tersimpan</th><th>Status</th><th>Sumber</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    }).join('');
  }

  document.getElementById('detailModal').classList.remove('hidden');
}

// ==========================================
// UPLOAD EXCEL & IMPORT
// ==========================================
document.getElementById('uploadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fileInput = document.getElementById('excelFileInput');
  const year = document.getElementById('uploadYear').value;
  if (!fileInput.files.length) return;

  const file = fileInput.files[0];
  const base64Data = await readFileAsBase64(file);

  try {
    const btn = document.getElementById('btnPreviewUpload');
    btn.disabled = true;
    btn.textContent = 'Memproses...';

    const res = await callApi('mcu.upload', {
      fileName: file.name,
      year: year,
      base64Data: base64Data
    });

    state.currentBatchId = res.batchId;
    document.getElementById('uploadPreviewPanel').classList.remove('hidden');
    document.getElementById('uploadSummaryMeta').innerHTML = `
      <strong>Batch ID:</strong> <code>${res.batchId}</code> |
      <strong>Format Terdeteksi:</strong> ${res.formatDetected} |
      <strong>Baris Sumber:</strong> ${res.totalRows} |
      <strong>Item Terpetakan:</strong> ${res.validRowCount}
    `;

    const errBox = document.getElementById('uploadErrorsBox');
    if (res.errors && res.errors.length) {
      errBox.textContent = `Peringatan baris bermasalah (${res.errors.length}): ` + res.errors.map(x => `Baris ${x.row}: ${x.message}`).join(' | ');
      errBox.classList.remove('hidden');
    } else {
      errBox.classList.add('hidden');
    }

    const unkBox = document.getElementById('uploadUnknownParamsBox');
    if (res.unknownParameters && res.unknownParameters.length) {
      unkBox.textContent = `Parameter belum terdaftar di Master Parameter (akan berstatus REVIEW): ${res.unknownParameters.join(', ')}`;
      unkBox.classList.remove('hidden');
    } else {
      unkBox.classList.add('hidden');
    }

    document.getElementById('uploadPreviewBody').innerHTML = (res.previewRows || []).map(p => `
      <tr>
        <td>${p.sourceRow}</td>
        <td>${p.employeeNumber || '-'}</td>
        <td>${p.employeeName}</td>
        <td>${p.examDate}</td>
        <td>${p.parameterName}</td>
        <td>${p.rawValue}</td>
      </tr>
    `).join('');
  } catch (err) {
    alert('Gagal pratinjau file: ' + err.message);
  } finally {
    const btn = document.getElementById('btnPreviewUpload');
    btn.disabled = false;
    btn.textContent = 'Unggah & Pratinjau';
  }
});

document.getElementById('btnConfirmImport').addEventListener('click', async () => {
  if (!state.currentBatchId) return;
  try {
    const policy = document.getElementById('duplicatePolicySelect').value;
    const res = await callApi('mcu.import.confirm', {
      batchId: state.currentBatchId,
      importMode: 'VALID_ONLY',
      duplicatePolicy: policy
    });
    alert(`Impor selesai! ${res.importedCount} hasil diproses (${res.newEmployees} karyawan baru).`);
    document.getElementById('uploadPreviewPanel').classList.add('hidden');
    state.currentBatchId = null;
    refreshDashboard();
  } catch (err) {
    alert('Gagal mengimpor data: ' + err.message);
  }
});

document.getElementById('btnCancelImport').addEventListener('click', async () => {
  if (!state.currentBatchId) return;
  await callApi('mcu.import.confirm', { batchId: state.currentBatchId, importMode: 'CANCEL' });
  document.getElementById('uploadPreviewPanel').classList.add('hidden');
  state.currentBatchId = null;
});

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = String(reader.result).split(',')[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ==========================================
// MASTER PARAMETER, USERS, AUDIT & EXPORT
// ==========================================
async function loadParametersDropdown() {
  const res = await callApi('parameters.list', {}, false);
  state.parameters = res.parameters || [];
  const groups = [...new Set(state.parameters.map(p => p.group_name).filter(Boolean))];
  const sel = document.getElementById('filterGroup');
  const currentVal = sel.value;
  sel.innerHTML = '<option value="">Semua Kelompok</option>' +
    groups.map(g => `<option value="${g}">${g}</option>`).join('');
  sel.value = currentVal;
}

async function refreshParametersTable() {
  await loadParametersDropdown();
  const isAdmin = String(state.user.role).toLowerCase() === 'admin';
  const tbody = document.getElementById('parametersTableBody');
  tbody.innerHTML = state.parameters.map(p => `
    <tr>
      <td><code>${p.parameter_id}</code></td>
      <td>${p.group_name}</td>
      <td><strong>${p.parameter_name}</strong></td>
      <td>${p.unit || '-'}</td>
      <td><code>${p.rule_type}</code></td>
      <td>${p.source_reference || '-'}</td>
      <td>v${p.version || 1}</td>
      <td>${p.is_active ? '<span class="status-badge st-NORMAL">Aktif</span>' : '<span class="status-badge st-REVIEW">Nonaktif</span>'}</td>
      ${isAdmin ? `<td><button class="btn btn-outline" onclick='editParameter(${JSON.stringify(p).replace(/'/g, "&apos;")})'>Edit</button></td>` : ''}
    </tr>
  `).join('');
}

window.editParameter = function(param) {
  document.getElementById('parameterFormCard').classList.remove('hidden');
  document.getElementById('paramId').value = param.parameter_id;
  document.getElementById('paramGroup').value = param.group_name;
  document.getElementById('paramName').value = param.parameter_name;
  document.getElementById('paramUnit').value = param.unit || '';
  document.getElementById('paramRuleType').value = param.rule_type || 'NO_RULE';
  document.getElementById('paramSourceRef').value = param.source_reference || '';
  document.getElementById('paramRuleJson').value = param.rule_definition_json || '{}';
  document.getElementById('paramIsActive').checked = Boolean(param.is_active);
};

document.getElementById('btnNewParameter').addEventListener('click', () => {
  document.getElementById('parameterForm').reset();
  document.getElementById('paramId').value = '';
  document.getElementById('paramRuleJson').value = '{}';
  document.getElementById('parameterFormCard').classList.remove('hidden');
});

document.getElementById('btnCancelParamForm').addEventListener('click', () => {
  document.getElementById('parameterFormCard').classList.add('hidden');
});

document.getElementById('parameterForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    parameter_id: document.getElementById('paramId').value || null,
    group_name: document.getElementById('paramGroup').value,
    parameter_name: document.getElementById('paramName').value,
    unit: document.getElementById('paramUnit').value,
    rule_type: document.getElementById('paramRuleType').value,
    source_reference: document.getElementById('paramSourceRef').value,
    rule_definition_json: document.getElementById('paramRuleJson').value,
    is_active: document.getElementById('paramIsActive').checked
  };
  await callApi('parameters.save', { parameter: payload });
  document.getElementById('parameterFormCard').classList.add('hidden');
  refreshParametersTable();
});

async function refreshUsersTable() {
  const res = await callApi('users.list');
  const tbody = document.getElementById('usersTableBody');
  tbody.innerHTML = (res.users || []).map(u => `
    <tr>
      <td><code>${u.user_id}</code></td>
      <td>${u.username}</td>
      <td>${u.display_name}</td>
      <td>${u.role}</td>
      <td>${u.is_active ? 'Aktif' : 'Nonaktif'}</td>
      <td>${String(u.last_login_at || '').slice(0, 16).replace('T', ' ') || '-'}</td>
      <td>
        <button class="btn btn-outline" onclick="toggleUser('${u.user_id}', ${!u.is_active})">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
      </td>
    </tr>
  `).join('');
}

window.toggleUser = async function(targetUserId, nextActive) {
  await callApi('users.disable', { targetUserId, isActive: nextActive });
  refreshUsersTable();
};

document.getElementById('userForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await callApi('users.save', {
    userData: {
      username: document.getElementById('newUsername').value,
      display_name: document.getElementById('newDisplayName').value,
      role: document.getElementById('newUserRole').value,
      password: document.getElementById('newUserPassword').value
    }
  });
  e.target.reset();
  refreshUsersTable();
});

async function refreshAuditTable() {
  const res = await callApi('audit.list', { limit: 100 });
  const tbody = document.getElementById('auditTableBody');
  tbody.innerHTML = (res.logs || []).map(l => `
    <tr>
      <td>${String(l.event_time || '').slice(0, 19).replace('T', ' ')}</td>
      <td><code>${l.actor_user_id}</code></td>
      <td><strong>${l.event_type}</strong></td>
      <td>${l.target_id}</td>
      <td>${l.result}</td>
      <td><small>${l.metadata_minimal}</small></td>
    </tr>
  `).join('');
}

document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await callApi('auth.changePassword', {
      oldPassword: document.getElementById('oldPasswordInput').value,
      newPassword: document.getElementById('newPasswordInput').value
    });
    alert('Kata sandi berhasil diperbarui.');
    e.target.reset();
  } catch (err) {
    alert(err.message);
  }
});

// Ekspor HTML & PDF
async function handleExport(format) {
  try {
    const res = await callApi('reports.export', { format, filters: getActiveFilters() });
    if (format === 'HTML' && res.htmlContent) {
      const blob = new Blob([res.htmlContent], { type: 'text/html;charset=utf-8' });
      triggerDownload(blob, res.fileName);
    } else if (format === 'PDF' && res.base64) {
      const byteChars = atob(res.base64);
      const byteNums = new Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteNums[i] = byteChars.charCodeAt(i);
      const blob = new Blob([new Uint8Array(byteNums)], { type: 'application/pdf' });
      triggerDownload(blob, res.fileName);
    }
  } catch (err) {
    alert('Gagal mengekspor laporan: ' + err.message);
  }
}

function triggerDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ==========================================
// EVENT LISTENERS UTAMA
// ==========================================
document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = document.getElementById('gasUrlInput').value.trim();
  const username = document.getElementById('usernameInput').value.trim();
  const password = document.getElementById('passwordInput').value;

  state.apiUrl = url;
  localStorage.setItem('ayo_cek_gas_url', url);

  try {
    const btn = document.getElementById('btnLogin');
    btn.disabled = true;
    btn.textContent = 'Memeriksa kredensial...';

    const res = await callApi('auth.login', { username, password }, false);
    state.token = res.token;
    state.user = res.user;
    state.expiresAt = new Date(res.expiresAt).getTime();

    sessionStorage.setItem('ayo_cek_token', state.token);
    sessionStorage.setItem('ayo_cek_user', JSON.stringify(state.user));
    sessionStorage.setItem('ayo_cek_expires_at', String(state.expiresAt));

    await showAppShell();
  } catch (err) {
    showLoginView(err.message);
  } finally {
    const btn = document.getElementById('btnLogin');
    btn.disabled = false;
    btn.textContent = 'Masuk ke Sistem';
  }
});

document.getElementById('btnLogout').addEventListener('click', async () => {
  try { await callApi('auth.logout', {}, false); } catch (e) {}
  forceSessionExpired('Anda telah keluar dari sistem.');
});

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.getElementById('btnApplyFilter').addEventListener('click', () => {
  updateContextualVisual(document.getElementById('filterGroup').value);
  if (state.currentView === 'dashboard') refreshDashboard();
  if (state.currentView === 'results') refreshResultsTable();
});

document.getElementById('btnResetFilter').addEventListener('click', () => {
  document.getElementById('filterEmployee').value = '';
  document.getElementById('filterYear').value = '';
  document.getElementById('filterDate').value = '';
  document.getElementById('filterDay').value = '';
  document.getElementById('filterGroup').value = '';
  document.getElementById('filterStatus').value = '';
  updateContextualVisual('');
  if (state.currentView === 'dashboard') refreshDashboard();
  if (state.currentView === 'results') refreshResultsTable();
});

document.getElementById('filterGroup').addEventListener('change', (e) => {
  updateContextualVisual(e.target.value);
});

document.getElementById('empSearchInput').addEventListener('input', () => refreshEmployeesTable());
document.getElementById('btnExportHtml').addEventListener('click', () => handleExport('HTML'));
document.getElementById('btnExportPdf').addEventListener('click', () => handleExport('PDF'));
document.getElementById('btnCloseModal').addEventListener('click', () => document.getElementById('detailModal').classList.add('hidden'));

// Mobile drawer
document.getElementById('btnOpenSidebar').addEventListener('click', () => {
  document.getElementById('sidebar').classList.add('open');
  document.getElementById('sidebarOverlay').classList.remove('hidden');
});
document.getElementById('btnCloseSidebar').addEventListener('click', () => {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebarOverlay').classList.add('hidden');
});
document.getElementById('sidebarOverlay').addEventListener('click', () => {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebarOverlay').classList.add('hidden');
});

// Bootstrap awal halaman
(function init() {
  if (state.token && state.user && state.apiUrl && Date.now() < state.expiresAt) {
    showAppShell();
  } else {
    showLoginView();
  }
})();