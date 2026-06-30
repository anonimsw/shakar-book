const app = document.getElementById('app');
const toastEl = document.getElementById('toast');

let books = [];
let currentView = { name: 'library' };
let pollTimer = null;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  setTimeout(() => { toastEl.hidden = true; }, 2600);
}

function fmtSize(book) {
  return book.pages ? `${book.pages} стр.` : '';
}

function fmtDuration(seconds) {
  if (!seconds) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

async function loadBooks() {
  const res = await fetch('/api/books');
  books = await res.json();
  render();
  manageBackgroundPolling();
}

function manageBackgroundPolling() {
  const hasActive = books.some((b) => b.status === 'queued' || b.status === 'converting' || b.status === 'synthesizing');
  clearTimeout(pollTimer);
  if (hasActive) {
    pollTimer = setTimeout(loadBooks, 1200);
  }
}

function statusBadges(book) {
  const badges = [];

  if (book.status === 'error') {
    badges.push(`<span class="badge error">Ошибка</span>`);
    return badges.join('');
  }

  if (book.pdfPath) {
    badges.push(`<span class="badge ready">PDF готов</span>`);
  } else if (book.status === 'converting' || book.status === 'queued') {
    badges.push(`<span class="badge working">Конвертация ${book.progress || 0}%</span>`);
  }

  if (book.audioPath) {
    badges.push(`<span class="badge ready">Аудио готово</span>`);
  } else if (book.status === 'synthesizing') {
    badges.push(`<span class="badge working">Озвучивание ${book.progress || 0}%</span>`);
  } else if (book.pdfPath) {
    badges.push(`<span class="badge pending">Аудио не запрошено</span>`);
  }

  return badges.join('');
}

function initials(title) {
  return title.trim().slice(0, 1).toUpperCase() || '?';
}

// ---------- Рендер: библиотека ----------

function renderLibrary() {
  const totalMb = 0; // в этом демо без реального учёта квоты

  if (books.length === 0) {
    app.innerHTML = `
      <div class="lib-header">
        <div><h1>Моя библиотека</h1></div>
        <button class="primary" id="btn-add">Добавить книгу</button>
      </div>
      <div class="empty-state">
        <h3>Здесь пока пусто</h3>
        <p>Загрузите файл книги — получите PDF и аудиоверсию.</p>
      </div>
    `;
  } else {
    app.innerHTML = `
      <div class="lib-header">
        <div>
          <h1>Моя библиотека</h1>
          <p>${books.length} ${books.length === 1 ? 'книга' : 'книги'}</p>
        </div>
        <button class="primary" id="btn-add">Добавить книгу</button>
      </div>
      <div class="grid">
        ${books.map((b) => `
          <div class="card" data-id="${b.id}">
            <div class="card-top">
              <div class="cover">${initials(b.title)}</div>
              <div>
                <p class="card-title">${escapeHtml(b.title)}</p>
                <p class="card-author">${escapeHtml(b.author || 'Автор не указан')}</p>
              </div>
            </div>
            <div class="badges">${statusBadges(b)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  document.getElementById('btn-add').onclick = () => openUploadModal();
  document.querySelectorAll('.card').forEach((card) => {
    card.onclick = () => {
      currentView = { name: 'book', id: card.dataset.id };
      render();
    };
  });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- Рендер: модалка загрузки ----------

let pendingFile = null;

function openUploadModal() {
  pendingFile = null;
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-head">
        <h3>Добавить книгу</h3>
        <button class="icon-btn" id="btn-close">✕</button>
      </div>
      <div class="dropzone" id="dropzone">
        <div>Перетащите файл или нажмите, чтобы выбрать</div>
        <div style="margin-top:6px;font-size:12px;">FB2, EPUB, DOCX, TXT, PDF — до 50 МБ</div>
        <input type="file" id="file-input" accept=".fb2,.epub,.docx,.txt,.pdf" style="display:none;" />
      </div>
      <div class="field-group">
        <label class="field">Название</label>
        <input type="text" id="in-title" placeholder="Тихий Дон" />
      </div>
      <div class="field-group">
        <label class="field">Автор</label>
        <input type="text" id="in-author" placeholder="М. Шолохов" />
      </div>
      <label class="consent">
        <input type="checkbox" id="in-consent" />
        Подтверждаю, что владею правами на использование этого файла
      </label>
      <div class="form-error" id="form-error" style="display:none;"></div>
      <button class="primary" id="btn-submit" style="width:100%;">Загрузить и обработать</button>
    </div>
  `;
  document.body.appendChild(overlay);

  const dropzone = overlay.querySelector('#dropzone');
  const fileInput = overlay.querySelector('#file-input');
  const errorEl = overlay.querySelector('#form-error');

  dropzone.onclick = () => fileInput.click();
  dropzone.ondragover = (e) => e.preventDefault();
  dropzone.ondrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]);
  };
  fileInput.onchange = () => { if (fileInput.files[0]) setFile(fileInput.files[0]); };

  function setFile(file) {
    pendingFile = file;
    dropzone.classList.add('has-file');
    dropzone.innerHTML = `<div>Файл выбран</div><div class="filename">${escapeHtml(file.name)}</div>`;
    const titleInput = overlay.querySelector('#in-title');
    if (!titleInput.value) {
      titleInput.value = file.name.replace(/\.[^.]+$/, '');
    }
  }

  overlay.querySelector('#btn-close').onclick = () => overlay.remove();
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  overlay.querySelector('#btn-submit').onclick = async () => {
    errorEl.style.display = 'none';
    const title = overlay.querySelector('#in-title').value.trim();
    const author = overlay.querySelector('#in-author').value.trim();
    const consent = overlay.querySelector('#in-consent').checked;

    if (!pendingFile) return showError('Выберите файл книги');
    if (!title) return showError('Укажите название книги');
    if (!consent) return showError('Подтвердите права на использование файла');

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.style.display = 'block';
    }

    const fd = new FormData();
    fd.append('file', pendingFile);
    fd.append('title', title);
    fd.append('author', author);
    fd.append('consent', 'true');

    const btn = overlay.querySelector('#btn-submit');
    btn.disabled = true;
    btn.textContent = 'Загружаем…';

    try {
      const res = await fetch('/api/books', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить файл');
      overlay.remove();
      showToast('Книга добавлена, идёт обработка');
      await loadBooks();
    } catch (err) {
      showError(err.message);
      btn.disabled = false;
      btn.textContent = 'Загрузить и обработать';
    }
  };
}

// ---------- Рендер: страница книги ----------

let audioEl = null;

function renderBookPage(id) {
  const book = books.find((b) => b.id === id);
  if (!book) { currentView = { name: 'library' }; return render(); }

  const pdfReady = !!book.pdfPath;
  const audioReady = !!book.audioPath;
  const isSynthesizing = book.status === 'synthesizing';
  const isConverting = book.status === 'queued' || book.status === 'converting';

  app.innerHTML = `
    <button class="back-link" id="btn-back">← К библиотеке</button>
    <div class="book-panel">
      <div class="book-head">
        <div class="book-cover">${initials(book.title)}</div>
        <div>
          <h2>${escapeHtml(book.title)}</h2>
          <p style="color:var(--ink-muted);margin:4px 0 0;">${escapeHtml(book.author || 'Автор не указан')}</p>
          <p class="book-meta">${audioReady ? fmtDuration(book.audioSeconds) + ' озвучки' : ''}</p>
        </div>
      </div>

      ${book.status === 'error' ? `<p style="color:var(--red);margin-bottom:18px;">Ошибка обработки: ${escapeHtml(book.error || '')}</p>` : ''}

      ${isConverting ? `
        <div class="progress-row" style="margin-bottom:22px;">
          <span>Конвертация в PDF</span>
          <div class="progress-track"><div class="progress-fill" style="width:${book.progress || 0}%"></div></div>
          <span>${book.progress || 0}%</span>
        </div>
      ` : ''}

      <div class="actions">
        <button class="primary" id="btn-dl-pdf" ${!pdfReady ? 'disabled' : ''}>Скачать PDF</button>
        ${audioReady
          ? `<button id="btn-dl-audio">Скачать аудио (WAV)</button>`
          : `<button id="btn-request-audio" ${!pdfReady || isSynthesizing ? 'disabled' : ''}>${isSynthesizing ? 'Озвучивается…' : 'Озвучить книгу'}</button>`
        }
        ${pdfReady ? `<button id="btn-open-pdf">Открыть PDF</button>` : ''}
        <button id="btn-delete">Удалить</button>
      </div>

      ${isSynthesizing ? `
        <div class="progress-row" style="margin-bottom:18px;">
          <span>Озвучивание</span>
          <div class="progress-track"><div class="progress-fill" style="width:${book.progress || 0}%"></div></div>
          <span>${book.progress || 0}%</span>
        </div>
      ` : ''}

      ${audioReady ? `
        <div class="divider">
          <p style="font-size:13px;color:var(--ink-muted);margin:0 0 10px;">Прослушать онлайн</p>
          <div class="player">
            <button class="play-btn" id="btn-play">▶</button>
            <div class="progress-track"><div class="progress-fill" id="audio-progress" style="width:0%"></div></div>
            <span class="timecode" id="audio-time">0:00 / ${fmtDuration(book.audioSeconds)}</span>
          </div>
        </div>
      ` : ''}
    </div>
  `;

  document.getElementById('btn-back').onclick = () => { currentView = { name: 'library' }; render(); };

  if (pdfReady) {
    document.getElementById('btn-dl-pdf').onclick = () => {
      window.location.href = `/api/books/${book.id}/download/pdf`;
    };
    document.getElementById('btn-open-pdf').onclick = () => {
      window.open(`/api/books/${book.id}/download/pdf`, '_blank');
    };
  }

  if (audioReady) {
    document.getElementById('btn-dl-audio').onclick = () => {
      window.location.href = `/api/books/${book.id}/download/audio`;
    };
    setupPlayer(book);
  } else if (pdfReady && !isSynthesizing) {
    document.getElementById('btn-request-audio').onclick = async () => {
      await fetch(`/api/books/${book.id}/audio`, { method: 'POST' });
      showToast('Озвучивание запущено');
      await loadBooks();
    };
  }

  document.getElementById('btn-delete').onclick = async () => {
    if (!confirm('Удалить книгу со всеми файлами?')) return;
    await fetch(`/api/books/${book.id}`, { method: 'DELETE' });
    currentView = { name: 'library' };
    await loadBooks();
  };
}

function setupPlayer(book) {
  if (audioEl) { audioEl.pause(); audioEl = null; }
  audioEl = new Audio(`/api/books/${book.id}/download/audio`);

  const btn = document.getElementById('btn-play');
  const progressFill = document.getElementById('audio-progress');
  const timeEl = document.getElementById('audio-time');

  btn.onclick = () => {
    if (audioEl.paused) {
      audioEl.play();
      btn.textContent = '⏸';
    } else {
      audioEl.pause();
      btn.textContent = '▶';
    }
  };

  audioEl.ontimeupdate = () => {
    const pct = audioEl.duration ? (audioEl.currentTime / audioEl.duration) * 100 : 0;
    progressFill.style.width = pct + '%';
    timeEl.textContent = `${fmtDuration(audioEl.currentTime)} / ${fmtDuration(book.audioSeconds)}`;
  };
  audioEl.onended = () => { btn.textContent = '▶'; };
}

// ---------- Маршрутизация ----------

function render() {
  if (currentView.name === 'library') renderLibrary();
  if (currentView.name === 'book') renderBookPage(currentView.id);
}

loadBooks();
