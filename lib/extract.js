const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const JSZip = require('jszip');
const { parseStringPromise } = require('xml2js');

// Возвращает { chapters: [{ title, text }] }

function splitPlainTextIntoChapters(raw) {
  const chapterRegex = /^\s*(глава|часть|chapter|part)\s+[\divxlcIVXLC]+.*$/im;
  const lines = raw.split(/\r?\n/);
  const chapters = [];
  let current = { title: 'Начало', text: [] };

  for (const line of lines) {
    if (chapterRegex.test(line) && current.text.join('').trim().length > 0) {
      chapters.push({ title: current.title, text: current.text.join('\n').trim() });
      current = { title: line.trim(), text: [] };
    } else if (chapterRegex.test(line)) {
      current.title = line.trim();
    } else {
      current.text.push(line);
    }
  }
  chapters.push({ title: current.title, text: current.text.join('\n').trim() });
  return chapters.filter((c) => c.text.length > 0);
}

async function extractTxt(filePath) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  return { chapters: splitPlainTextIntoChapters(raw) };
}

async function extractDocx(filePath) {
  const result = await mammoth.extractRawText({ path: filePath });
  return { chapters: splitPlainTextIntoChapters(result.value) };
}

async function extractFb2(filePath) {
  const xml = fs.readFileSync(filePath, 'utf-8');
  const parsed = await parseStringPromise(xml, { explicitArray: true, ignoreAttrs: false });
  const body = parsed?.FictionBook?.body?.[0];
  const chapters = [];

  function textFromNode(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map(textFromNode).join(' ');
    if (node._) return node._;
    let out = '';
    for (const key of Object.keys(node)) {
      if (key === '$') continue;
      out += textFromNode(node[key]) + '\n';
    }
    return out;
  }

  const sections = body?.section || [];
  sections.forEach((section, i) => {
    const titleNode = section.title?.[0];
    const title = titleNode ? textFromNode(titleNode).trim().replace(/\s+/g, ' ') : `Глава ${i + 1}`;
    const paragraphs = (section.p || []).map(textFromNode).join('\n\n');
    chapters.push({ title: title || `Глава ${i + 1}`, text: paragraphs.trim() });
  });

  if (chapters.length === 0) {
    return { chapters: splitPlainTextIntoChapters(textFromNode(body)) };
  }
  return { chapters: chapters.filter((c) => c.text.length > 0) };
}

async function extractEpub(filePath) {
  const data = fs.readFileSync(filePath);
  const zip = await JSZip.loadAsync(data);
  const htmlFiles = Object.keys(zip.files)
    .filter((name) => /\.(xhtml|html|htm)$/i.test(name))
    .sort();

  const chapters = [];
  for (const name of htmlFiles) {
    const content = await zip.files[name].async('string');
    const titleMatch = content.match(/<h[12][^>]*>(.*?)<\/h[12]>/i);
    const text = content
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&laquo;/g, '«')
      .replace(/&raquo;/g, '»')
      .replace(/\n{2,}/g, '\n\n')
      .trim();

    if (text.length > 30) {
      const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : `Раздел ${chapters.length + 1}`;
      chapters.push({ title, text });
    }
  }

  if (chapters.length === 0) {
    return { chapters: [{ title: 'Книга', text: 'Не удалось извлечь текст из EPUB.' }] };
  }
  return { chapters };
}

async function extractByExtension(filePath, originalName) {
  const ext = path.extname(originalName).toLowerCase();
  if (ext === '.txt') return extractTxt(filePath);
  if (ext === '.docx') return extractDocx(filePath);
  if (ext === '.fb2') return extractFb2(filePath);
  if (ext === '.epub') return extractEpub(filePath);
  throw new Error(`Формат ${ext} пока не поддерживается конвертером в этом демо`);
}

module.exports = { extractByExtension, splitPlainTextIntoChapters };
