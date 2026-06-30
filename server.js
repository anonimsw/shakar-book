const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { nanoid } = require('nanoid');

const db = require('./lib/db');
const { extractByExtension } = require('./lib/extract');
const { generatePdf } = require('./lib/pdf');
const { synthesizeBookToWav } = require('./lib/tts');

const app = express();
const PORT = process.env.PORT || 3000;

const UPLOAD_DIR = path.join(__dirname, 'uploads');
const STORAGE_DIR = path.join(__dirname, 'storage');
[UPLOAD_DIR, STORAGE_DIR].forEach((d) => fs.mkdirSync(d, { recursive: true }));

const ALLOWED_EXT = ['.txt', '.docx', '.fb2', '.epub', '.pdf'];
const MAX_SIZE = 50 * 1024 * 1024; // 50 МБ

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: MAX_SIZE },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) {
      return cb(new Error(`Формат ${ext} не поддерживается`));
    }
    cb(null, true);
  },
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/files', express.static(STORAGE_DIR));

// ---------- Простая внутрипроцессная очередь фоновых задач ----------
// В проде это место для Redis + BullMQ/Celery — здесь для демо
// достаточно последовательной асинхронной обработки.
const queue = [];
let processing = false;

function enqueue(job) {
  queue.push(job);
  processQueue();
}

async function processQueue() {
  if (processing) return;
  processing = true;
  while (queue.length > 0) {
    const job = queue.shift();
    try {
      await job();
    } catch (err) {
      console.error('Job failed:', err);
    }
  }
  processing = false;
}

// ---------- API ----------

app.get('/api/books', (req, res) => {
  res.json(db.listBooks());
});

app.get('/api/books/:id', (req, res) => {
  const book = db.getBook(req.params.id);
  if (!book) return res.status(404).json({ error: 'Книга не найдена' });
  res.json(book);
});

app.delete('/api/books/:id', (req, res) => {
  const book = db.getBook(req.params.id);
  if (book) {
    [book.pdfPath, book.audioPath, book.sourcePath].forEach((p) => {
      if (p && fs.existsSync(p)) fs.unlinkSync(p);
    });
  }
  db.deleteBook(req.params.id);
  res.json({ ok: true });
});

app.post('/api/books', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });

  const { title, author, consent } = req.body;
  if (consent !== 'true') {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Нужно подтвердить права на файл' });
  }
  if (!title || !title.trim()) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: 'Укажите название книги' });
  }

  const id = nanoid(10);
  const bookDir = path.join(STORAGE_DIR, id);
  fs.mkdirSync(bookDir, { recursive: true });

  const sourcePath = path.join(bookDir, 'source' + path.extname(req.file.originalname));
  fs.renameSync(req.file.path, sourcePath);

  const book = {
    id,
    title: title.trim(),
    author: (author || '').trim(),
    originalName: req.file.originalname,
    sourcePath,
    pdfPath: null,
    audioPath: null,
    pages: null,
    audioSeconds: null,
    status: 'queued', // queued -> converting -> synthesizing -> ready / error
    progress: 0,
    error: null,
    createdAt: Date.now(),
  };
  db.insertBook(book);

  enqueue(() => processBook(id));

  res.status(201).json(book);
});

app.post('/api/books/:id/audio', (req, res) => {
  const book = db.getBook(req.params.id);
  if (!book) return res.status(404).json({ error: 'Книга не найдена' });
  if (book.audioPath) return res.json(book);

  db.updateBook(book.id, { status: 'synthesizing', progress: 0 });
  enqueue(() => synthesizeAudioForExistingBook(book.id));
  res.json(db.getBook(book.id));
});

app.get('/api/books/:id/download/pdf', (req, res) => {
  const book = db.getBook(req.params.id);
  if (!book || !book.pdfPath) return res.status(404).send('PDF ещё не готов');
  res.download(book.pdfPath, `${book.title}.pdf`);
});

app.get('/api/books/:id/download/audio', (req, res) => {
  const book = db.getBook(req.params.id);
  if (!book || !book.audioPath) return res.status(404).send('Аудио ещё не готово');
  res.download(book.audioPath, `${book.title}.wav`);
});

// ---------- Обработка ----------

async function processBook(id) {
  const book = db.getBook(id);
  if (!book) return;

  try {
    db.updateBook(id, { status: 'converting', progress: 10 });

    const ext = path.extname(book.originalName).toLowerCase();
    const bookDir = path.dirname(book.sourcePath);
    const pdfPath = path.join(bookDir, 'book.pdf');

    if (ext === '.pdf') {
      // Уже PDF — просто используем как есть
      fs.copyFileSync(book.sourcePath, pdfPath);
      db.updateBook(id, { pdfPath, progress: 50, status: 'ready', chapters: null });
      return;
    }

    const { chapters } = await extractByExtension(book.sourcePath, book.originalName);
    await generatePdf({ title: book.title, author: book.author, chapters }, pdfPath);

    // сохраняем главы во временный json, чтобы переиспользовать при озвучке
    fs.writeFileSync(path.join(bookDir, 'chapters.json'), JSON.stringify(chapters));

    db.updateBook(id, { pdfPath, progress: 50, status: 'ready' });
  } catch (err) {
    db.updateBook(id, { status: 'error', error: err.message });
  }
}

async function synthesizeAudioForExistingBook(id) {
  const book = db.getBook(id);
  if (!book) return;

  try {
    const bookDir = path.dirname(book.sourcePath);
    const chaptersFile = path.join(bookDir, 'chapters.json');
    if (!fs.existsSync(chaptersFile)) {
      throw new Error('Для этого файла озвучка пока не поддерживается (исходник был PDF)');
    }
    const chapters = JSON.parse(fs.readFileSync(chaptersFile, 'utf-8'));
    const audioPath = path.join(bookDir, 'audio.wav');

    const seconds = await synthesizeBookToWav(chapters, audioPath, (percent) => {
      db.updateBook(id, { progress: percent });
    });

    db.updateBook(id, {
      audioPath,
      audioSeconds: Math.round(seconds),
      status: 'ready',
      progress: 100,
    });
  } catch (err) {
    db.updateBook(id, { status: 'error', error: err.message });
  }
}

app.use((err, req, res, next) => {
  res.status(400).json({ error: err.message });
});

app.listen(PORT, () => {
  console.log(`Личная библиотека запущена: http://localhost:${PORT}`);
});
