const fs = require('fs');
const path = require('path');

const DB_FILE = path.join(__dirname, '..', 'storage', 'db.json');

function load() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ books: [] }, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
}

function save(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

function listBooks() {
  return load().books.sort((a, b) => b.createdAt - a.createdAt);
}

function getBook(id) {
  return load().books.find((b) => b.id === id) || null;
}

function insertBook(book) {
  const data = load();
  data.books.push(book);
  save(data);
  return book;
}

function updateBook(id, patch) {
  const data = load();
  const idx = data.books.findIndex((b) => b.id === id);
  if (idx === -1) return null;
  data.books[idx] = { ...data.books[idx], ...patch };
  save(data);
  return data.books[idx];
}

function deleteBook(id) {
  const data = load();
  data.books = data.books.filter((b) => b.id !== id);
  save(data);
}

module.exports = { listBooks, getBook, insertBook, updateBook, deleteBook };
