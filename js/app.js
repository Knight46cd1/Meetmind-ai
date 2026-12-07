import { MeetingRecorder } from './recorder.js';
import { analyzeMeetingAudio } from './gemini.js';
import { getSettings, saveSettings, saveMeeting, getAllMeetings, getMeetingById, deleteMeeting } from './storage.js';
import { buildMarkdown, buildPlainText, downloadFile } from './exporter.js';
import { initAuth, lockApp } from './auth.js';

let appInitialized = false;

// State
let currentAudioBlob = null;
let currentAudioName = 'recording.webm';
let currentAudioMime = 'audio/webm';
let currentAudioUrl = null;
let currentBookmarks = [];
let currentMeeting = null;
let renamingSpeakerId = null;

// DOM Elements
const el = (id) => document.getElementById(id);

const sidebar = el('sidebar');
const historyList = el('historyList');
const apiStatusDot = el('apiStatusDot');
const topbarTitle = el('topbarTitle');
const exportActions = el('exportActions');

const studioSection = el('studioSection');
const recStatusBadge = el('recStatusBadge');
const recTimer = el('recTimer');
const btnStartRec = el('btnStartRec');
const btnPauseRec = el('btnPauseRec');
const btnBookmark = el('btnBookmark');
const btnStopRec = el('btnStopRec');
const bookmarksPreview = el('bookmarksPreview');
const bookmarksChips = el('bookmarksChips');

const uploadDropzone = el('uploadDropzone');
const audioFileInput = el('audioFileInput');
const audioReadyBar = el('audioReadyBar');
const audioPlayer = el('audioPlayer');
const audioFileInfo = el('audioFileInfo');
const btnDownloadAudio = el('btnDownloadAudio');
const btnAnalyzeGemini = el('btnAnalyzeGemini');

const processingCard = el('processingCard');
const processingTitle = el('processingTitle');
const processingDesc = el('processingDesc');
const processingProgress = el('processingProgress');

const resultsContainer = el('resultsContainer');
const resTitle = el('resTitle');
const resDate = el('resDate');
const resSummary = el('resSummary');
const speakersChips = el('speakersChips');
const topicsList = el('topicsList');
const transcriptList = el('transcriptList');
const actionsTableBody = el('actionsTableBody');
const transcriptSearch = el('transcriptSearch');
const speakerFilter = el('speakerFilter');
const topicFilter = el('topicFilter');

// Modals
const settingsModal = el('settingsModal');
const apiKeyInput = el('apiKeyInput');
const modelSelect = el('modelSelect');
const renameModal = el('renameModal');
const renameSpeakerInput = el('renameSpeakerInput');

// Recorder instance
const recorder = new MeetingRecorder({
  canvas: el('waveformCanvas'),
  onTimerTick: (timeStr) => {
    recTimer.textContent = timeStr;
  },
  onStop: ({ blob, mimeType, bookmarks }) => {
    currentBookmarks = bookmarks;
    setAudioReady(blob, `meeting_${formatFileDate()}.webm`, mimeType);
    updateRecorderUI('idle');
    showToast('Đã ghi âm xong! Nhấn "Tổng hợp bằng Gemini" để tạo biên bản.', 'success');
  }
});

// Init
async function init() {
  refreshApiStatus();
  await refreshHistory();
  bindEvents();
}

function bindEvents() {
  // Mobile sidebar
  el('btnToggleSidebar').addEventListener('click', () => {
    sidebar.classList.toggle('open');
  });

  // Lock App
  el('btnLockApp').addEventListener('click', () => {
    sidebar.classList.remove('open');
    lockApp();
  });

  // New Meeting
  el('btnNewMeeting').addEventListener('click', resetToNewMeeting);

  // Recorder controls
  btnStartRec.addEventListener('click', async () => {
    const sourceMode = document.querySelector('input[name="audioSource"]:checked').value;
    try {
      currentBookmarks = [];
      bookmarksChips.innerHTML = '';
      bookmarksPreview.style.display = 'none';
      recTimer.textContent = '00:00:00';
      await recorder.start(sourceMode);
      updateRecorderUI('recording');
    } catch (err) {
      showToast(err.message || 'Không thể truy cập thiết bị ghi âm.', 'error');
    }
  });

  btnPauseRec.addEventListener('click', () => {
    if (recorder.state === 'recording') {
      recorder.pause();
      updateRecorderUI('paused');
    } else if (recorder.state === 'paused') {
      recorder.resume();
      updateRecorderUI('recording');
    }
  });

  btnBookmark.addEventListener('click', () => {
    const bm = recorder.addBookmark();
    bookmarksPreview.style.display = 'block';
    const chip = document.createElement('span');
    chip.className = 'bookmark-chip';
    chip.textContent = `${bm.time} • ${bm.label}`;
    bookmarksChips.appendChild(chip);
  });

  btnStopRec.addEventListener('click', () => {
    recorder.stop();
  });

  // Upload Dropzone
  uploadDropzone.addEventListener('click', () => audioFileInput.click());
  uploadDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadDropzone.classList.add('dragover');
  });
  uploadDropzone.addEventListener('dragleave', () => {
    uploadDropzone.classList.remove('dragover');
  });
  uploadDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadDropzone.classList.remove('dragover');
    if (e.dataTransfer.files?.length) {
      handleUploadedFile(e.dataTransfer.files[0]);
    }
  });
  audioFileInput.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      handleUploadedFile(e.target.files[0]);
    }
  });

  // Audio actions
  btnDownloadAudio.addEventListener('click', () => {
    if (!currentAudioBlob) return;
    const url = URL.createObjectURL(currentAudioBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentAudioName;
    a.click();
    URL.revokeObjectURL(url);
  });

  btnAnalyzeGemini.addEventListener('click', runGeminiAnalysis);

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      el(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // Transcript filters
  transcriptSearch.addEventListener('input', renderTranscript);
  speakerFilter.addEventListener('change', renderTranscript);
  topicFilter.addEventListener('change', renderTranscript);

  // Editable title
  resTitle.addEventListener('blur', async () => {
    if (!currentMeeting) return;
    const newTitle = resTitle.textContent.trim();
    if (newTitle && newTitle !== currentMeeting.analysis.title) {
      currentMeeting.analysis.title = newTitle;
      topbarTitle.textContent = newTitle;
      await saveMeeting(currentMeeting);
      await refreshHistory();
    }
  });

  // Export buttons
  el('btnCopyMd').addEventListener('click', async () => {
    if (!currentMeeting) return;
    await navigator.clipboard.writeText(buildMarkdown(currentMeeting));
    showToast('Đã sao chép biên bản Markdown vào clipboard!', 'success');
  });

  el('btnExportMd').addEventListener('click', () => {
    if (!currentMeeting) return;
    const safeName = sanitizeFilename(currentMeeting.analysis.title || 'bien-ban-hop');
    downloadFile(buildMarkdown(currentMeeting), `${safeName}.md`, 'text/markdown;charset=utf-8');
  });

  el('btnExportTxt').addEventListener('click', () => {
    if (!currentMeeting) return;
    const safeName = sanitizeFilename(currentMeeting.analysis.title || 'bien-ban-hop');
    downloadFile(buildPlainText(currentMeeting), `${safeName}.txt`, 'text/plain;charset=utf-8');
  });

  el('btnPrintPdf').addEventListener('click', () => {
    window.print();
  });

  // Settings Modal
  el('btnOpenSettings').addEventListener('click', () => {
    const s = getSettings();
    apiKeyInput.value = s.apiKey;
    modelSelect.value = s.model;
    settingsModal.style.display = 'flex';
  });

  el('btnToggleKey').addEventListener('click', () => {
    const isPass = apiKeyInput.type === 'password';
    apiKeyInput.type = isPass ? 'text' : 'password';
    el('btnToggleKey').textContent = isPass ? 'Ẩn' : 'Hiện';
  });

  const closeSettings = () => { settingsModal.style.display = 'none'; };
  el('btnCloseSettings').addEventListener('click', closeSettings);
  el('btnCancelSettings').addEventListener('click', closeSettings);
  el('btnSaveSettings').addEventListener('click', () => {
    saveSettings({ apiKey: apiKeyInput.value, model: modelSelect.value });
    refreshApiStatus();
    closeSettings();
    showToast('Đã lưu cài đặt Gemini API.', 'success');
  });

  // Rename Speaker Modal
  const closeRename = () => { renameModal.style.display = 'none'; renamingSpeakerId = null; };
  el('btnCloseRename').addEventListener('click', closeRename);
  el('btnCancelRename').addEventListener('click', closeRename);
  el('btnSaveRename').addEventListener('click', applySpeakerRename);
  renameSpeakerInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applySpeakerRename();
  });
}

function updateRecorderUI(state) {
  if (state === 'recording') {
    recStatusBadge.textContent = 'Đang ghi âm';
    recStatusBadge.className = 'rec-badge recording';
    btnStartRec.style.display = 'none';
    btnPauseRec.style.display = 'inline-flex';
    btnPauseRec.textContent = 'Tạm dừng';
    btnBookmark.style.display = 'inline-flex';
    btnStopRec.style.display = 'inline-flex';
  } else if (state === 'paused') {
    recStatusBadge.textContent = 'Tạm dừng';
    recStatusBadge.className = 'rec-badge paused';
    btnPauseRec.textContent = 'Tiếp tục';
  } else {
    recStatusBadge.textContent = 'Sẵn sàng';
    recStatusBadge.className = 'rec-badge';
    btnStartRec.style.display = 'inline-flex';
    btnPauseRec.style.display = 'none';
    btnBookmark.style.display = 'none';
    btnStopRec.style.display = 'none';
  }
}

function handleUploadedFile(file) {
  currentBookmarks = [];
  setAudioReady(file, file.name, file.type || 'audio/mpeg');
  showToast(`Đã tải file "${file.name}". Nhấn "Tổng hợp bằng Gemini" để bắt đầu.`, 'success');
}

function setAudioReady(blob, name, mimeType) {
  currentAudioBlob = blob;
  currentAudioName = name;
  currentAudioMime = mimeType;

  if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
  currentAudioUrl = URL.createObjectURL(blob);
  audioPlayer.src = currentAudioUrl;

  const sizeMB = (blob.size / (1024 * 1024)).toFixed(2);
  audioFileInfo.textContent = `${name} • ${sizeMB} MB`;
  audioReadyBar.style.display = 'flex';
}

async function runGeminiAnalysis() {
  if (!currentAudioBlob) {
    showToast('Chưa có file âm thanh nào để tổng hợp.', 'error');
    return;
  }

  const { apiKey, model } = getSettings();
  if (!apiKey) {
    showToast('Bạn chưa nhập Gemini API Key. Hãy mở phần Cài đặt ở góc dưới bên trái.', 'error');
    el('btnOpenSettings').click();
    return;
  }

  processingCard.style.display = 'flex';
  resultsContainer.style.display = 'none';
  btnAnalyzeGemini.disabled = true;
  processingProgress.style.width = '10%';

  try {
    const analysis = await analyzeMeetingAudio({
      apiKey,
      model,
      audioBlob: currentAudioBlob,
      mimeType: currentAudioMime,
      meetingTitle: el('meetingTitleInput').value.trim(),
      language: el('meetingLangSelect').value,
      speakerHints: el('speakerHintsInput').value.trim(),
      bookmarks: currentBookmarks,
      onProgress: (pct, msg) => {
        processingProgress.style.width = `${pct}%`;
        processingTitle.textContent = msg;
      }
    });

    const meeting = {
      id: `mtg_${Date.now()}`,
      createdAt: Date.now(),
      audioName: currentAudioName,
      audioMime: currentAudioMime,
      audioBlob: currentAudioBlob,
      analysis
    };

    await saveMeeting(meeting);
    currentMeeting = meeting;
    await refreshHistory();
    renderMeetingResults(meeting);
    showToast('Tổng hợp cuộc họp thành công!', 'success');
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Có lỗi xảy ra khi gọi Gemini API.', 'error');
  } finally {
    processingCard.style.display = 'none';
    btnAnalyzeGemini.disabled = false;
  }
}

function renderMeetingResults(meeting) {
  currentMeeting = meeting;
  const { analysis, createdAt } = meeting;

  topbarTitle.textContent = analysis.title || 'Biên bản cuộc họp';
  exportActions.style.display = 'flex';
  resultsContainer.style.display = 'block';

  resTitle.textContent = analysis.title || 'Biên bản cuộc họp';
  resDate.textContent = new Date(createdAt).toLocaleString('vi-VN');
  resSummary.textContent = analysis.executive_summary || '';

  // Render Speakers Chips
  const speakers = analysis.speakers || [];
  speakersChips.innerHTML = '';
  speakerFilter.innerHTML = '<option value="all">Tất cả người nói</option>';

  speakers.forEach((spk, idx) => {
    const colorClass = `spk-color-${idx % 6}`;
    const chip = document.createElement('button');
    chip.className = `speaker-chip ${colorClass}`;
    chip.title = spk.role_hint ? `${spk.role_hint} — Nhấn để đổi tên` : 'Nhấn để đổi tên';
    chip.innerHTML = `<span>${escapeHtml(spk.label)}</span>`;
    if (spk.role_hint) {
      chip.innerHTML += `<small style="opacity:0.75">(${escapeHtml(spk.role_hint)})</small>`;
    }
    chip.addEventListener('click', () => openRenameModal(spk.id, spk.label));
    speakersChips.appendChild(chip);

    const opt = document.createElement('option');
    opt.value = spk.id;
    opt.textContent = spk.label;
    speakerFilter.appendChild(opt);
  });

  // Render Topics
  const topics = analysis.topics || [];
  topicsList.innerHTML = '';
  topicFilter.innerHTML = '<option value="all">Tất cả nội dung</option>';

  topics.forEach((t, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    opt.textContent = `${idx + 1}. ${t.title}`;
    topicFilter.appendChild(opt);

    const card = document.createElement('div');
    card.className = 'topic-card';

    const pointsHtml = (t.key_points || []).map((kp) => `<li>${escapeHtml(kp)}</li>`).join('');
    const decisionsHtml = (t.decisions || []).length
      ? `<div class="topic-decisions"><strong>Quyết định đã chốt:</strong> ${t.decisions.map(escapeHtml).join(' • ')}</div>`
      : '';

    card.innerHTML = `
      <div class="topic-header">
        <div class="topic-title">${idx + 1}. ${escapeHtml(t.title)}</div>
        ${t.time_range ? `<span class="topic-time" data-time="${escapeHtml(t.time_range.split('-')[0].trim())}">${escapeHtml(t.time_range)}</span>` : ''}
      </div>
      <p class="topic-summary">${escapeHtml(t.summary || '')}</p>
      ${pointsHtml ? `<ul class="topic-points">${pointsHtml}</ul>` : ''}
      ${decisionsHtml}
    `;

    card.querySelector('.topic-time')?.addEventListener('click', (e) => {
      seekAudioToTimestamp(e.target.dataset.time);
    });

    topicsList.appendChild(card);
  });

  // Render Action Items
  renderActionItems();

  // Render Transcript
  renderTranscript();
}

function renderActionItems() {
  const { analysis } = currentMeeting;
  const speakerMap = new Map((analysis.speakers || []).map((s) => [s.id, s.label]));
  const items = analysis.action_items || [];

  actionsTableBody.innerHTML = '';
  if (!items.length) {
    actionsTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-muted)">Không có đầu việc nào được ghi nhận.</td></tr>';
    return;
  }

  items.forEach((item, idx) => {
    const assignee = (item.assignee_speaker_id && speakerMap.get(item.assignee_speaker_id)) || item.assignee_name || 'Chưa phân công';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td>${escapeHtml(item.task)}</td>
      <td>${escapeHtml(assignee)}</td>
      <td>${escapeHtml(item.deadline || 'Chưa xác định')}</td>
    `;
    actionsTableBody.appendChild(tr);
  });
}

function renderTranscript() {
  if (!currentMeeting) return;
  const { analysis } = currentMeeting;
  const speakers = analysis.speakers || [];
  const topics = analysis.topics || [];

  const speakerIndexMap = new Map(speakers.map((s, idx) => [s.id, idx]));
  const speakerNameMap = new Map(speakers.map((s) => [s.id, s.label]));

  const query = transcriptSearch.value.trim().toLowerCase();
  const selectedSpk = speakerFilter.value;
  const selectedTopic = topicFilter.value;

  const list = (analysis.transcript || []).filter((u) => {
    if (selectedSpk !== 'all' && u.speaker_id !== selectedSpk) return false;
    if (selectedTopic !== 'all' && String(u.topic_index) !== selectedTopic) return false;
    if (query && !u.text.toLowerCase().includes(query)) return false;
    return true;
  });

  transcriptList.innerHTML = '';
  if (!list.length) {
    transcriptList.innerHTML = '<div class="history-empty">Không tìm thấy đoạn hội thoại phù hợp.</div>';
    return;
  }

  list.forEach((u) => {
    const spkIdx = speakerIndexMap.get(u.speaker_id) ?? 0;
    const spkName = speakerNameMap.get(u.speaker_id) || u.speaker_id || 'Người nói';
    const topicTitle = topics[u.topic_index]?.title || '';

    const card = document.createElement('div');
    card.className = 'utterance-card';
    card.innerHTML = `
      <div class="utterance-meta">
        <span class="utterance-speaker spk-color-${spkIdx % 6}">${escapeHtml(spkName)}</span>
        <span class="utterance-time" title="Nhấn để nghe tại mốc này">${escapeHtml(u.timestamp)}</span>
        ${topicTitle ? `<span class="utterance-topic-tag">${escapeHtml(topicTitle)}</span>` : ''}
      </div>
      <div class="utterance-text">${escapeHtml(u.text)}</div>
    `;

    card.querySelector('.utterance-time').addEventListener('click', () => {
      seekAudioToTimestamp(u.timestamp);
    });

    transcriptList.appendChild(card);
  });
}

function openRenameModal(speakerId, currentLabel) {
  renamingSpeakerId = speakerId;
  renameSpeakerInput.value = currentLabel;
  renameModal.style.display = 'flex';
  renameSpeakerInput.focus();
  renameSpeakerInput.select();
}

async function applySpeakerRename() {
  if (!currentMeeting || !renamingSpeakerId) return;
  const newName = renameSpeakerInput.value.trim();
  if (!newName) return;

  const spk = currentMeeting.analysis.speakers.find((s) => s.id === renamingSpeakerId);
  if (spk) {
    spk.label = newName;
  }

  await saveMeeting(currentMeeting);
  renameModal.style.display = 'none';
  renamingSpeakerId = null;
  renderMeetingResults(currentMeeting);
  showToast(`Đã đổi tên thành "${newName}" trên toàn bộ biên bản.`, 'success');
}

async function refreshHistory() {
  const meetings = await getAllMeetings();
  historyList.innerHTML = '';

  if (!meetings.length) {
    historyList.innerHTML = '<div class="history-empty">Chưa có cuộc họp nào được lưu.</div>';
    return;
  }

  meetings.forEach((m) => {
    const item = document.createElement('div');
    item.className = `history-item ${currentMeeting?.id === m.id ? 'active' : ''}`;
    item.innerHTML = `
      <div class="history-item-info">
        <div class="history-item-title">${escapeHtml(m.analysis?.title || 'Cuộc họp')}</div>
        <div class="history-item-meta">${new Date(m.createdAt).toLocaleString('vi-VN')}</div>
      </div>
      <button class="btn-delete-history" title="Xóa cuộc họp">&times;</button>
    `;

    item.querySelector('.history-item-info').addEventListener('click', async () => {
      const full = await getMeetingById(m.id);
      if (full) {
        if (full.audioBlob) {
          setAudioReady(full.audioBlob, full.audioName || 'meeting.webm', full.audioMime || 'audio/webm');
        } else {
          audioReadyBar.style.display = 'none';
        }
        renderMeetingResults(full);
        await refreshHistory();
        sidebar.classList.remove('open');
      }
    });

    item.querySelector('.btn-delete-history').addEventListener('click', async (e) => {
      e.stopPropagation();
      await deleteMeeting(m.id);
      if (currentMeeting?.id === m.id) {
        resetToNewMeeting();
      }
      await refreshHistory();
      showToast('Đã xóa cuộc họp khỏi lịch sử.');
    });

    historyList.appendChild(item);
  });
}

function resetToNewMeeting() {
  currentMeeting = null;
  currentAudioBlob = null;
  currentBookmarks = [];
  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = null;
  }
  audioReadyBar.style.display = 'none';
  resultsContainer.style.display = 'none';
  exportActions.style.display = 'none';
  topbarTitle.textContent = 'Phiên họp mới';
  el('meetingTitleInput').value = '';
  el('speakerHintsInput').value = '';
  recTimer.textContent = '00:00:00';
  bookmarksPreview.style.display = 'none';
  bookmarksChips.innerHTML = '';
  refreshHistory();
  sidebar.classList.remove('open');
}

function seekAudioToTimestamp(ts) {
  if (!audioPlayer.src) return;
  const parts = ts.split(':').map(Number);
  let seconds = 0;
  if (parts.length === 2) {
    seconds = parts[0] * 60 + parts[1];
  } else if (parts.length === 3) {
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (!Number.isNaN(seconds)) {
    audioPlayer.currentTime = seconds;
    audioPlayer.play().catch(() => {});
  }
}

function refreshApiStatus() {
  const { apiKey } = getSettings();
  if (apiKey) {
    apiStatusDot.classList.add('connected');
    apiStatusDot.title = 'Đã cấu hình Gemini API Key';
  } else {
    apiStatusDot.classList.remove('connected');
    apiStatusDot.title = 'Chưa cấu hình API Key';
  }
}

function showToast(message, type = 'info') {
  const container = el('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4200);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeFilename(name) {
  return name.toLowerCase().replace(/[^a-z0-9\u00C0-\u1EF9]+/gi, '-').replace(/^-|-$/g, '') || 'bien-ban-hop';
}

function formatFileDate() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
}

initAuth(() => {
  if (!appInitialized) {
    appInitialized = true;
    init();
  }
});
