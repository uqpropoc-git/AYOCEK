/**
 * AYO-CEK Frontend Controller (GitHub Pages -> Google Apps Script API)
 * Endpoint GAS dibaca dari config.js sehingga user hanya input username & password.
 */

const CONFIG_OBJ = window.AYO_CEK_CONFIG || {};
const SESSION_DURATION_MS = Number(CONFIG_OBJ.SESSION_DURATION_MS) || (10 * 60 * 1000);
const DEFAULT_GAS_URL = String(CONFIG_OBJ.GAS_WEB_APP_URL || '').trim();

const state = {
  apiUrl: DEFAULT_GAS_URL || (localStorage.getItem('ayo_cek_gas_url') || '').trim(),
  token: sessionStorage.getItem('ayo_cek_token') || '',
  user: JSON.parse(sessionStorage.getItem('ayo_cek_user') || 'null'),
  expiresAt: Number(sessionStorage.getItem('ayo_cek_expires_at') || '0'),
  currentView: 'dashboard',
  parameters: [],
  currentBatchId: null,
  donutChart: null,
  barChart: null,
  timerInterval: null,
  deferredPwaPrompt: null
};

function byId_(id) {
  return document.getElementById(id);
}

function escapeHtml_(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveApiUrl_() {
  const fromConfig = String(window.AYO_CEK_CONFIG?.GAS_WEB_APP_URL || '').trim();
  if (fromConfig && !fromConfig.includes('GANTI_DENGAN_DEPLOYMENT_ID_ANDA')) {
    return fromConfig;
  }
  return state.apiUrl || fromConfig;
}

async function callApi(action, payload = {}, isUserActivity = true) {
  const endpoint = resolveApiUrl_();
  if (!endpoint || endpoint.includes('GANTI_DENGAN_DEPLOYMENT_ID_ANDA')) {
    throw new Error('URL Web App Google Apps Script belum dikonfigurasi pada file config.js.');
  }

  const body = Object.assign({
    action: action,
    token: state.token,
    isUserActivity: isUserActivity
  }, payload);

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body)
  });

  const rawText = await res.text();
  let data;
  try {
    data = JSON.parse(rawText);
  } catch (e) {
    throw new Error('Respons server bukan JSON valid. Periksa deployment Web App Google Apps Script.');
  }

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

  const tick = () => {
    const remainingMs = state.expiresAt - Date.now();
    if (remainingMs <= 0) {
      forceSessionExpired('Sesi berakhir otomatis setelah 10 menit tanpa aktivitas.');
      return;
    }
    const totalSec = Math.floor(remainingMs / 1000);
    const min = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const sec = String(totalSec % 60).padStart(2, '0');
    const label = `Sesi aktif: ${min}:${sec}`;

    const el = byId_('sessionTimerDisplay');
    if (el) el.textContent = label;

    const mobileTimerEl = byId_('mobileSessionTimer');
    if (mobileTimerEl) mobileTimerEl.textContent = label;
  };

  tick();
  state.timerInterval = setInterval(tick, 1000);
}

function showLoginView(errorMsg = '') {
  const appShell = byId_('appShell');
  const loginView = byId_('loginView');
  if (appShell) appShell.classList.add('hidden');
  if (loginView) loginView.classList.remove('hidden');

  const errBox = byId_('loginError');
  if (errBox) {
    if (errorMsg) {
      errBox.textContent = errorMsg;
      errBox.classList.remove('hidden');
    } else {
      errBox.textContent = '';
      errBox.classList.add('hidden');
    }
  }
}

async function showAppShell() {
  const loginView = byId_('loginView');
  const appShell = byId_('appShell');
  if (loginView) loginView.classList.add('hidden');
  if (appShell) appShell.classList.remove('hidden');

  const displayName = state.user?.display_name || state.user?.username || 'Pengguna';
  const nameEl = byId_('sidebarUserName');
  const roleEl = byId_('sidebarUserRole');
  if (nameEl) nameEl.textContent = displayName;
  if (roleEl) roleEl.textContent = `Role: ${state.user?.role || 'user'}`;

  const mobileUserEl = byId_('mobileUserText');
  if (mobileUserEl) mobileUserEl.textContent = displayName;

  const isAdmin = String(state.user?.role || '').toLowerCase() === 'admin';
  document.querySelectorAll('.admin-only').forEach(el => {
    el.classList.toggle('hidden', !isAdmin);
  });

  startSessionCountdown();

  try {
    await loadParametersDropdown();
  } catch (err) {
    console.warn('Gagal memuat daftar parameter awal:', err.message);
  }

  const groupSelect = byId_('filterGroup');
  updateContextualVisual(groupSelect ? groupSelect.value : '');
  switchView('dashboard');
}

function switchView(viewName) {
  state.currentView = viewName;
  document.querySelectorAll('.view-section').forEach(sec => sec.classList.add('hidden'));
  const targetSec = byId_(`view-${viewName}`);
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
  const pageTitle = byId_('pageTitle');
  const pageSubtitle = byId_('pageSubtitle');
  if (pageTitle) pageTitle.textContent = info[0];
  if (pageSubtitle) pageSubtitle.textContent = info[1];

  const sidebar = byId_('sidebar');
  const overlay = byId_('sidebarOverlay');
  if (sidebar) sidebar.classList.remove('open');
  if (overlay) overlay.classList.add('hidden');

  if (viewName === 'dashboard') refreshDashboard();
  if (viewName === 'results') refreshResultsTable();
  if (viewName === 'employees') refreshEmployeesTable();
  if (viewName === 'parameters') refreshParametersTable();
  if (viewName === 'users') refreshUsersTable();
  if (viewName === 'audit') refreshAuditTable();
}

function getActiveFilters() {
  return {
    employeeQuery: (byId_('filterEmployee')?.value || '').trim(),
    year: byId_('filterYear')?.value || '',
    date: byId_('filterDate')?.value || '',
    dayOfWeek: byId_('filterDay')?.value || '',
    groupName: byId_('filterGroup')?.value || '',
    status: byId_('filterStatus')?.value || ''
  };
}

function updateContextualVisual(groupName) {
  const g = String(groupName || '').toUpperCase();
  const container = byId_('contextualSvgContainer');
  const label = byId_('contextualLabel');
  if (!container || !label) return;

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
  void container.offsetWidth;
  container.classList.add('anim-pulse');
  label.textContent = desc;
}

async function refreshDashboard() {
  try {
    const res = await callApi('dashboard.summary', { filters: getActiveFilters() });
    const kpi = res.kpi || {};
    if (byId_('kpiEmployees')) byId_('kpiEmployees').textContent = kpi.totalEmployees ?? 0;
    if (byId_('kpiExams')) byId_('kpiExams').textContent = kpi.totalExaminations ?? 0;
    if (byId_('kpiNormal')) byId_('kpiNormal').textContent = kpi.normalCount ?? 0;
    if (byId_('kpiAbnormal')) byId_('kpiAbnormal').textContent = kpi.abnormalCount ?? 0;
    if (byId_('kpiReview')) byId_('kpiReview').textContent = kpi.reviewCount ?? 0;

    renderCharts(kpi, res.topFindings || []);
    renderRecentBatches(res.recentBatches || []);
  } catch (err) {
    console.error('Error refreshDashboard:', err);
  }
}

function renderCharts(kpi, topFindings) {
  const donutCanvas = byId_('statusDonutChart');
  if (donutCanvas && typeof Chart !== 'undefined') {
    const donutCtx = donutCanvas.getContext('2d');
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
  }

  const barCanvas = byId_('topFindingsBarChart');
  if (barCanvas && typeof Chart !== 'undefined') {
    const barCtx = barCanvas.getContext('2d');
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
}

function renderRecentBatches(batches) {
  const tbody = byId_('recentBatchesBody');
  if (!tbody) return;
  if (!batches.length) {
    tbody.innerHTML = '<tr><td colspan="7">Belum ada riwayat unggahan.</td></tr>';
    return;
  }
  tbody.innerHTML = batches.map(b => `
    <tr>
      <td><code>${escapeHtml_(b.batch_id)}</code></td>
      <td>${escapeHtml_(b.file_name)}</td>
      <td>${escapeHtml_(b.year_folder)}</td>
      <td>${escapeHtml_(b.uploaded_by)}</td>
      <td>${escapeHtml_(String(b.uploaded_at || '').slice(0, 16).replace('T', ' '))}</td>
      <td><span class="status-badge st-NORMAL">${escapeHtml_(b.process_status)}</span></td>
      <td>${escapeHtml_(b.accepted_rows ?? 0)}</td>
    </tr>
  `).join('');
}

function formatStatusBadge(status) {
  const map = {
    NORMAL: 'Normal',
    ABNORMAL_LOW: 'Rendah (Luar Rujukan)',
    ABNORMAL_HIGH: 'Tinggi (Luar Rujukan)',
    ABNORMAL_CATEGORY: 'Kategori Luar Rujukan',
    REVIEW: 'Perlu Review',
    NOT_REPORTED: 'Tidak Dilaporkan'
  };
  const safeStatus = escapeHtml_(status);
  return `<span class="status-badge st-${safeStatus}">${escapeHtml_(map[status] || status)}</span>`;
}

async function refreshResultsTable() {
  const tbody = byId_('mcuResultsBody');
  const badge = byId_('resultsCountBadge');
  if (!tbody) return;

  try {
    const res = await callApi('mcu.search', { filters: getActiveFilters(), page: 1, pageSize: 100 });
    const list = res.results || [];
    if (badge) badge.textContent = `${res.total ?? list.length} hasil`;

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="8">Tidak ada data hasil MCU yang sesuai filter.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(r => `
      <tr>
        <td>${escapeHtml_(r.examination_date)}<br><small>${escapeHtml_(r.examination_day)}</small></td>
        <td><a href="#" onclick="openEmployeeDetail('${escapeHtml_(r.employee_id)}');return false;"><strong>${escapeHtml_(r.employee_name)}</strong></a><br><small>${escapeHtml_(r.employee_number || '-')}</small></td>
        <td>${escapeHtml_(r.group_name)}</td>
        <td>${escapeHtml_(r.parameter_name)}</td>
        <td><strong>${escapeHtml_(r.raw_value)}</strong> ${escapeHtml_(r.unit)}</td>
        <td>${escapeHtml_(r.reference_snapshot || '-')}</td>
        <td>${formatStatusBadge(r.status)}</td>
        <td><small>${escapeHtml_(r.review_note || '-')}</small></td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8">Gagal memuat hasil MCU: ${escapeHtml_(err.message)}</td></tr>`;
  }
}

async function refreshEmployeesTable() {
  const tbody = byId_('employeesTableBody');
  if (!tbody) return;
  const q = (byId_('empSearchInput')?.value || '').trim();

  try {
    const res = await callApi('employees.list', { query: q });
    const list = res.employees || [];
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5">Belum ada data karyawan.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map(e => `
      <tr>
        <td>${escapeHtml_(e.employee_number || '-')}</td>
        <td><strong>${escapeHtml_(e.employee_name)}</strong></td>
        <td>${escapeHtml_(e.department || '-')}</td>
        <td>${escapeHtml_(e.gender || '-')}</td>
        <td><button type="button" class="btn btn-outline" onclick="openEmployeeDetail('${escapeHtml_(e.employee_id)}')">Lihat Detail MCU</button></td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5">Gagal memuat data karyawan: ${escapeHtml_(err.message)}</td></tr>`;
  }
}

window.openEmployeeDetail = async function(employeeId) {
  const year = byId_('filterYear')?.value || '';
  const res = await callApi('mcu.detail', { employeeId, year });
  const emp = res.employee || {};

  const titleEl = byId_('detailModalTitle');
  const discEl = byId_('detailDisclaimerBox');
  const body = byId_('detailGroupedBody');

  if (titleEl) {
    titleEl.textContent = `Detail MCU: ${emp.employee_name || employeeId} (${emp.employee_number || '-'})`;
  }
  if (discEl) discEl.textContent = res.disclaimer || '';

  const grouped = res.groupedResults || {};
  const groups = Object.keys(grouped);

  if (body) {
    if (!groups.length) {
      body.innerHTML = '<p>Belum ada hasil pemeriksaan tercatat untuk karyawan ini.</p>';
    } else {
      body.innerHTML = groups.map(gName => {
        const items = grouped[gName];
        const rowsHtml = items.map(it => `
          <tr>
            <td>${escapeHtml_(it.examination_date)}</td>
            <td>${escapeHtml_(it.parameter_name)}</td>
            <td><strong>${escapeHtml_(it.raw_value)}</strong> ${escapeHtml_(it.unit)}</td>
            <td>${escapeHtml_(it.reference_snapshot || '-')}</td>
            <td>${formatStatusBadge(it.status)}</td>
            <td><small>${escapeHtml_(it.source_file || '-')} (baris ${escapeHtml_(it.source_row || '-')})</small></td>
          </tr>
        `).join('');
        return `
          <div class="sub-card">
            <h4>Kelompok: ${escapeHtml_(gName)}</h4>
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
  }

  const modal = byId_('detailModal');
  if (modal) modal.classList.remove('hidden');
};

byId_('uploadForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fileInput = byId_('excelFileInput');
  const year = byId_('uploadYear')?.value || String(new Date().getFullYear());
  if (!fileInput || !fileInput.files.length) return;

  const file = fileInput.files[0];
  const base64Data = await readFileAsBase64(file);
  const btn = byId_('btnPreviewUpload');

  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memproses...';
    }

    const res = await callApi('mcu.upload', {
      fileName: file.name,
      year: year,
      base64Data: base64Data
    });

    state.currentBatchId = res.batchId;
    const panel = byId_('uploadPreviewPanel');
    if (panel) panel.classList.remove('hidden');

    const metaBox = byId_('uploadSummaryMeta');
    if (metaBox) {
      metaBox.innerHTML = `
        <strong>Batch ID:</strong> <code>${escapeHtml_(res.batchId)}</code> |
        <strong>Format Terdeteksi:</strong> ${escapeHtml_(res.formatDetected)} |
        <strong>Baris Sumber:</strong> ${escapeHtml_(res.totalRows)} |
        <strong>Item Terpetakan:</strong> ${escapeHtml_(res.validRowCount)}
      `;
    }

    const errBox = byId_('uploadErrorsBox');
    if (errBox) {
      if (res.errors && res.errors.length) {
        errBox.textContent = `Peringatan baris bermasalah (${res.errors.length}): ` + res.errors.map(x => `Baris ${x.row}: ${x.message}`).join(' | ');
        errBox.classList.remove('hidden');
      } else {
        errBox.classList.add('hidden');
      }
    }

    const unkBox = byId_('uploadUnknownParamsBox');
    if (unkBox) {
      if (res.unknownParameters && res.unknownParameters.length) {
        unkBox.textContent = `Parameter belum terdaftar di Master Parameter (akan berstatus REVIEW): ${res.unknownParameters.join(', ')}`;
        unkBox.classList.remove('hidden');
      } else {
        unkBox.classList.add('hidden');
      }
    }

    const previewBody = byId_('uploadPreviewBody');
    if (previewBody) {
      previewBody.innerHTML = (res.previewRows || []).map(p => `
        <tr>
          <td>${escapeHtml_(p.sourceRow)}</td>
          <td>${escapeHtml_(p.employeeNumber || '-')}</td>
          <td>${escapeHtml_(p.employeeName)}</td>
          <td>${escapeHtml_(p.examDate)}</td>
          <td>${escapeHtml_(p.parameterName)}</td>
          <td>${escapeHtml_(p.rawValue)}</td>
        </tr>
      `).join('');
    }
  } catch (err) {
    alert('Gagal pratinjau file: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Unggah & Pratinjau';
    }
  }
});

byId_('btnConfirmImport')?.addEventListener('click', async () => {
  if (!state.currentBatchId) return;
  const btnConfirm = byId_('btnConfirmImport');
  try {
    if (btnConfirm) {
      btnConfirm.disabled = true;
      btnConfirm.textContent = 'Mengimpor...';
    }
    const policy = byId_('duplicatePolicySelect')?.value || 'UPDATE';
    const res = await callApi('mcu.import.confirm', {
      batchId: state.currentBatchId,
      importMode: 'VALID_ONLY',
      duplicatePolicy: policy
    });

    alert(`Impor selesai! ${res.importedCount} hasil diproses (${res.newEmployees} karyawan baru).`);
    byId_('uploadPreviewPanel')?.classList.add('hidden');
    state.currentBatchId = null;

    await loadParametersDropdown();
    await refreshDashboard();
    await refreshResultsTable();
  } catch (err) {
    alert('Gagal mengimpor data: ' + err.message);
  } finally {
    if (btnConfirm) {
      btnConfirm.disabled = false;
      btnConfirm.textContent = 'Konfirmasi & Impor Data';
    }
  }
});

byId_('btnCancelImport')?.addEventListener('click', async () => {
  if (!state.currentBatchId) return;
  try {
    await callApi('mcu.import.confirm', { batchId: state.currentBatchId, importMode: 'CANCEL' });
  } catch (e) {}
  byId_('uploadPreviewPanel')?.classList.add('hidden');
  state.currentBatchId = null;
});

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const resultStr = String(reader.result || '');
      const parts = resultStr.split(',');
      resolve(parts.length > 1 ? parts[1] : resultStr);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function loadParametersDropdown() {
  const res = await callApi('parameters.list', {}, false);
  state.parameters = res.parameters || [];
  const groups = [...new Set(state.parameters.map(p => p.group_name).filter(Boolean))];
  const sel = byId_('filterGroup');
  if (!sel) return;
  const currentVal = sel.value;
  sel.innerHTML = '<option value="">Semua Kelompok</option>' +
    groups.map(g => `<option value="${escapeHtml_(g)}">${escapeHtml_(g)}</option>`).join('');
  sel.value = currentVal;
}

async function refreshParametersTable() {
  await loadParametersDropdown();
  const isAdmin = String(state.user?.role || '').toLowerCase() === 'admin';
  const tbody = byId_('parametersTableBody');
  if (!tbody) return;

  tbody.innerHTML = state.parameters.map(p => `
    <tr>
      <td><code>${escapeHtml_(p.parameter_id)}</code></td>
      <td>${escapeHtml_(p.group_name)}</td>
      <td><strong>${escapeHtml_(p.parameter_name)}</strong></td>
      <td>${escapeHtml_(p.unit || '-')}</td>
      <td><code>${escapeHtml_(p.rule_type)}</code></td>
      <td>${escapeHtml_(p.source_reference || '-')}</td>
      <td>v${escapeHtml_(p.version || 1)}</td>
      <td>${p.is_active ? '<span class="status-badge st-NORMAL">Aktif</span>' : '<span class="status-badge st-REVIEW">Nonaktif</span>'}</td>
      ${isAdmin ? `<td><button type="button" class="btn btn-outline" onclick='editParameter(${JSON.stringify(p).replace(/'/g, "&apos;")})'>Edit</button></td>` : ''}
    </tr>
  `).join('');
}

window.editParameter = function(param) {
  byId_('parameterFormCard')?.classList.remove('hidden');
  byId_('paramId').value = param.parameter_id || '';
  byId_('paramGroup').value = param.group_name || '';
  byId_('paramName').value = param.parameter_name || '';
  byId_('paramUnit').value = param.unit || '';
  byId_('paramRuleType').value = param.rule_type || 'NO_RULE';
  byId_('paramSourceRef').value = param.source_reference || '';
  byId_('paramRuleJson').value = param.rule_definition_json || '{}';
  byId_('paramIsActive').checked = Boolean(param.is_active);
};

byId_('btnNewParameter')?.addEventListener('click', () => {
  byId_('parameterForm')?.reset();
  byId_('paramId').value = '';
  byId_('paramRuleJson').value = '{}';
  byId_('parameterFormCard')?.classList.remove('hidden');
});

byId_('btnCancelParamForm')?.addEventListener('click', () => {
  byId_('parameterFormCard')?.classList.add('hidden');
});

byId_('parameterForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    parameter_id: byId_('paramId').value || null,
    group_name: byId_('paramGroup').value,
    parameter_name: byId_('paramName').value,
    unit: byId_('paramUnit').value,
    rule_type: byId_('paramRuleType').value,
    source_reference: byId_('paramSourceRef').value,
    rule_definition_json: byId_('paramRuleJson').value,
    is_active: byId_('paramIsActive').checked
  };
  await callApi('parameters.save', { parameter: payload });
  byId_('parameterFormCard')?.classList.add('hidden');
  refreshParametersTable();
});

async function refreshUsersTable() {
  const tbody = byId_('usersTableBody');
  if (!tbody) return;
  const res = await callApi('users.list');
  tbody.innerHTML = (res.users || []).map(u => `
    <tr>
      <td><code>${escapeHtml_(u.user_id)}</code></td>
      <td>${escapeHtml_(u.username)}</td>
      <td>${escapeHtml_(u.display_name)}</td>
      <td>${escapeHtml_(u.role)}</td>
      <td>${u.is_active ? 'Aktif' : 'Nonaktif'}</td>
      <td>${escapeHtml_(String(u.last_login_at || '').slice(0, 16).replace('T', ' ') || '-')}</td>
      <td>
        <button type="button" class="btn btn-outline" onclick="toggleUser('${escapeHtml_(u.user_id)}', ${!u.is_active})">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
      </td>
    </tr>
  `).join('');
}

window.toggleUser = async function(targetUserId, nextActive) {
  await callApi('users.disable', { targetUserId, isActive: nextActive });
  refreshUsersTable();
};

byId_('userForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  await callApi('users.save', {
    userData: {
      username: byId_('newUsername').value,
      display_name: byId_('newDisplayName').value,
      role: byId_('newUserRole').value,
      password: byId_('newUserPassword').value
    }
  });
  e.target.reset();
  refreshUsersTable();
});

async function refreshAuditTable() {
  const tbody = byId_('auditTableBody');
  if (!tbody) return;
  const res = await callApi('audit.list', { limit: 100 });
  tbody.innerHTML = (res.logs || []).map(l => `
    <tr>
      <td>${escapeHtml_(String(l.event_time || '').slice(0, 19).replace('T', ' '))}</td>
      <td><code>${escapeHtml_(l.actor_user_id)}</code></td>
      <td><strong>${escapeHtml_(l.event_type)}</strong></td>
      <td>${escapeHtml_(l.target_id)}</td>
      <td>${escapeHtml_(l.result)}</td>
      <td><small>${escapeHtml_(l.metadata_minimal)}</small></td>
    </tr>
  `).join('');
}

byId_('changePasswordForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await callApi('auth.changePassword', {
      oldPassword: byId_('oldPasswordInput').value,
      newPassword: byId_('newPasswordInput').value
    });
    alert('Kata sandi berhasil diperbarui.');
    e.target.reset();
  } catch (err) {
    alert(err.message);
  }
});

async function handleExport(format) {
  try {
    const res = await callApi('reports.export', { format, filters: getActiveFilters() });
    if (format === 'HTML' && res.htmlContent) {
      const blob = new Blob([res.htmlContent], { type: 'text/html;charset=utf-8' });
      triggerDownload(blob, res.fileName || 'Laporan_AYO-CEK.html');
    } else if (format === 'PDF' && res.base64) {
      const byteChars = atob(res.base64);
      const byteNums = new Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteNums[i] = byteChars.charCodeAt(i);
      const blob = new Blob([new Uint8Array(byteNums)], { type: 'application/pdf' });
      triggerDownload(blob, res.fileName || 'Laporan_AYO-CEK.pdf');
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

byId_('loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = (byId_('usernameInput')?.value || '').trim();
  const password = byId_('passwordInput')?.value || '';

  const btn = byId_('btnLogin');
  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memeriksa kredensial...';
    }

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
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Masuk ke Sistem';
    }
  }
});

async function performLogout() {
  try { await callApi('auth.logout', {}, false); } catch (e) {}
  forceSessionExpired('Anda telah keluar dari sistem.');
}

byId_('btnLogout')?.addEventListener('click', performLogout);
byId_('btnMobileLogout')?.addEventListener('click', performLogout);

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

byId_('btnApplyFilter')?.addEventListener('click', () => {
  updateContextualVisual(byId_('filterGroup')?.value || '');
  if (state.currentView === 'dashboard') refreshDashboard();
  if (state.currentView === 'results') refreshResultsTable();
});

byId_('btnResetFilter')?.addEventListener('click', () => {
  if (byId_('filterEmployee')) byId_('filterEmployee').value = '';
  if (byId_('filterYear')) byId_('filterYear').value = '';
  if (byId_('filterDate')) byId_('filterDate').value = '';
  if (byId_('filterDay')) byId_('filterDay').value = '';
  if (byId_('filterGroup')) byId_('filterGroup').value = '';
  if (byId_('filterStatus')) byId_('filterStatus').value = '';
  updateContextualVisual('');
  if (state.currentView === 'dashboard') refreshDashboard();
  if (state.currentView === 'results') refreshResultsTable();
});

byId_('filterGroup')?.addEventListener('change', (e) => {
  updateContextualVisual(e.target.value);
});

byId_('empSearchInput')?.addEventListener('input', () => refreshEmployeesTable());
byId_('btnExportHtml')?.addEventListener('click', () => handleExport('HTML'));
byId_('btnExportPdf')?.addEventListener('click', () => handleExport('PDF'));
byId_('btnCloseModal')?.addEventListener('click', () => byId_('detailModal')?.classList.add('hidden'));

byId_('btnOpenSidebar')?.addEventListener('click', () => {
  byId_('sidebar')?.classList.add('open');
  byId_('sidebarOverlay')?.classList.remove('hidden');
});
byId_('btnCloseSidebar')?.addEventListener('click', () => {
  byId_('sidebar')?.classList.remove('open');
  byId_('sidebarOverlay')?.classList.add('hidden');
});
byId_('sidebarOverlay')?.addEventListener('click', () => {
  byId_('sidebar')?.classList.remove('open');
  byId_('sidebarOverlay')?.classList.add('hidden');
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredPwaPrompt = e;
  const installBtn = byId_('btnInstallPwa');
  if (installBtn) installBtn.style.display = 'block';
});

byId_('btnInstallPwa')?.addEventListener('click', async () => {
  if (!state.deferredPwaPrompt) return;
  state.deferredPwaPrompt.prompt();
  await state.deferredPwaPrompt.userChoice;
  state.deferredPwaPrompt = null;
  byId_('btnInstallPwa').style.display = 'none';
});

(function init() {
  const endpoint = resolveApiUrl_();
  if (state.token && state.user && endpoint && Date.now() < state.expiresAt) {
    showAppShell();
  } else {
    showLoginView();
  }
})();
