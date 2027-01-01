/* Test double for Google Drive, loaded with `node -r`. Runs the real Apps Script
   against an in-memory Drive and answers the server's fetch calls to script.google.com.
   GET ?test=... lets the test inspect it and inject faults. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const files = new Map(); // path (subfolders joined with /) -> { content, updatedAt }
const folders = new Set(['']);
// FAKE_DRIVE_SEED: a JSON file of path -> parsed content, so files outlive a restart
if (process.env.FAKE_DRIVE_SEED) {
  for (const [name, content] of Object.entries(JSON.parse(fs.readFileSync(process.env.FAKE_DRIVE_SEED, 'utf8')))) {
    files.set(name, { content: JSON.stringify(content), updatedAt: Date.now() });
    for (let dir = path.posix.dirname(name); dir !== '.'; dir = path.posix.dirname(dir)) folders.add(dir);
  }
}
const tabs = new Map(); // folder path + tab name -> rows
let clock = Date.now();
let fault = process.env.FAKE_DRIVE_FAULT || '';
let posts = 0;

const iterator = (items) => ({ hasNext: () => items.length > 0, next: () => items.shift() });
const fileHandle = (name) => ({
  getName: () => path.posix.basename(name),
  getId: () => name,
  getUrl: () => `https://drive.google.com/${name}`,
  isTrashed: () => false,
  getLastUpdated: () => new Date(files.get(name).updatedAt),
  getBlob: () => ({ getDataAsString: () => files.get(name).content }),
  setContent: (content) => write(name, content),
  setName: (nextName) => {
    const next = path.posix.join(path.posix.dirname(name), nextName);
    files.set(next, files.get(name));
    files.delete(name);
    return fileHandle(next);
  },
});
function write(name, content) {
  if (fault === 'lose_writes' && name.includes('Atis_Arsivi_')) content = content.replace(/"X"/g, '"9"');
  files.set(name, { content, updatedAt: (clock += 1000) });
}
const parentOf = (name) => (name.includes('/') ? path.posix.dirname(name) : '');
const folderHandle = (dir) => ({
  getUrl: () => `https://drive.google.com/folder/${dir}`,
  getFiles: () => iterator([...files.keys()].filter((name) => parentOf(name) === dir).map(fileHandle)),
  getFilesByName: (name) => {
    const full = path.posix.join(dir, name);
    if (name === 'OKZAR_Skor_Tablosu') return iterator(sheets.has(full) ? [{ getId: () => full }] : []);
    return iterator(files.has(full) ? [fileHandle(full)] : []);
  },
  getFoldersByName: (name) => {
    const full = path.posix.join(dir, name);
    return iterator(folders.has(full) ? [folderHandle(full)] : []);
  },
  createFolder: (name) => {
    folders.add(path.posix.join(dir, name));
    return folderHandle(path.posix.join(dir, name));
  },
  createFile: (name, content) => {
    write(path.posix.join(dir, name), content);
    return fileHandle(path.posix.join(dir, name));
  },
  addFile: (file) => sheets.add(path.posix.join(dir, 'OKZAR_Skor_Tablosu')) && file.moveTo(path.posix.join(dir, 'OKZAR_Skor_Tablosu')),
  removeFile: () => {},
});
const sheetHandle = (name) => ({
  clear: () => tabs.set(name, []),
  getLastRow: () => tabs.get(name).length,
  setFrozenRows: () => {},
  deleteRow: (row) => tabs.get(name).splice(row - 1, 1),
  getRange: (row, col, numRows, numCols) => ({
    getValues: () => tabs.get(name).slice(row - 1, row - 1 + numRows).map((r) => r.slice(col - 1, col - 1 + numCols)),
    setValues: (values) => {
      if (values.length !== numRows || values.some((v) => v.length !== numCols)) throw new Error('Range size mismatch');
      values.forEach((v, i) => (tabs.get(name)[row - 1 + i] = [...v]));
    },
    setBackground: () => {},
    setFontColor: () => {},
    setFontWeight: () => {},
  }),
});
// Tabs of a club's sheet are stored as "folder/tab"; the first club's have no prefix
const sheets = new Set();
const spreadsheet = (id) => {
  const book = { id };
  const tab = (name) => path.posix.join(parentOf(book.id), name);
  return Object.assign(book, {
    getId: () => book.id,
    getUrl: () => 'https://docs.google.com/sheet',
    getSheets: () => [...tabs.keys()].filter((name) => parentOf(name) === parentOf(book.id)),
    getSheetByName: (name) => (tabs.has(tab(name)) ? sheetHandle(tab(name)) : null),
    insertSheet: (name) => {
      tabs.set(tab(name), []);
      return sheetHandle(tab(name));
    },
    deleteSheet: () => {},
  });
};
let created = null;
const mails = [];

const lock = { waitLock: () => {}, releaseLock: () => {} };
const script = vm.createContext({
  MailApp: {
    sendEmail: (to, subject, body) => {
      if (fault === 'mail') throw new Error('fake mail failure');
      mails.push({ to, subject, body });
    },
  },
  Session: { getEffectiveUser: () => ({ getEmail: () => 'sahip@example.com' }) },
  DriveApp: {
    getFoldersByName: () => iterator([folderHandle('')]),
    getFileById: () => ({ moveTo: (id) => (created.id = id) }),
    getRootFolder: () => folderHandle(''),
  },
  SpreadsheetApp: { create: () => (created = spreadsheet('new')), openById: spreadsheet },
  LockService: { getScriptLock: () => lock, getUserLock: () => lock },
  MimeType: { PLAIN_TEXT: 'text/plain' },
  Utilities: { formatDate: () => 'stamp' },
  ContentService: {
    MimeType: { JSON: 'json' },
    createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
  },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'google-drive-sync.gs'), 'utf8'), script);

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  if (url.hostname !== 'script.google.com') return realFetch(input, options);
  if (fault === 'down') throw new Error('fake network failure');
  if (fault === (options.method === 'POST' ? 'slow_writes' : 'slow_reads')) await new Promise((r) => setTimeout(r, 3000));
  const parameter = Object.fromEntries(url.searchParams);
  if (fault === 'no_clubs') delete parameter.club; // an old script never looks at it
  if (options.method === 'POST') {
    posts += 1;
    const answer = script.doPost({ parameter, postData: { contents: options.body } }).text;
    // FAKE_DRIVE_DUMP: what Drive holds, readable after the server is gone
    if (process.env.FAKE_DRIVE_DUMP) fs.writeFileSync(process.env.FAKE_DRIVE_DUMP, JSON.stringify(Object.fromEntries([...files].map(([name, f]) => [name, JSON.parse(f.content)]))));
    return new Response(answer);
  }
  // Scripts deployed before the archive or the clubs existed answer unknown actions with a plain status
  if (fault === 'no_clubs' && parameter.action === 'club_info') return new Response('{"ok":true,"service":"old"}');
  if (fault === 'old_script' && /^archive_/.test(parameter.action || '')) return new Response('{"ok":true,"service":"old"}');
  return new Response(script.doGet({ parameter }).text);
};

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.searchParams.has('fault')) fault = url.searchParams.get('fault');
    res.end(
      JSON.stringify({
        posts,
        mails,
        files: Object.fromEntries([...files].map(([name, f]) => [name, JSON.parse(f.content)])),
        tabs: Object.fromEntries(tabs),
      })
    );
  })
  .listen(Number(process.env.FAKE_DRIVE_PORT), '127.0.0.1');
