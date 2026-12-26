/* Test double for Google Drive, loaded with `node -r`. Runs the real Apps Script
   against an in-memory Drive and answers the server's fetch calls to script.google.com.
   GET ?test=... lets the test inspect it and inject faults. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const files = new Map(); // name -> { content, updatedAt }
const tabs = new Map(); // tab name -> rows
let clock = Date.now();
let fault = process.env.FAKE_DRIVE_FAULT || '';
let posts = 0;

const iterator = (items) => ({ hasNext: () => items.length > 0, next: () => items.shift() });
const fileHandle = (name) => ({
  getName: () => name,
  getId: () => name,
  getUrl: () => `https://drive.google.com/${name}`,
  isTrashed: () => false,
  getLastUpdated: () => new Date(files.get(name).updatedAt),
  getBlob: () => ({ getDataAsString: () => files.get(name).content }),
  setContent: (content) => write(name, content),
  setName: (next) => {
    files.set(next, files.get(name));
    files.delete(name);
    return fileHandle(next);
  },
});
function write(name, content) {
  if (fault === 'lose_writes' && name.startsWith('Atis_Arsivi_')) content = content.replace(/"X"/g, '"9"');
  files.set(name, { content, updatedAt: (clock += 1000) });
}
const folder = {
  getUrl: () => 'https://drive.google.com/folder',
  getFiles: () => iterator([...files.keys()].map(fileHandle)),
  getFilesByName: (name) => iterator(files.has(name) ? [fileHandle(name)] : []),
  createFile: (name, content) => {
    write(name, content);
    return fileHandle(name);
  },
  addFile: () => {},
  removeFile: () => {},
};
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
const spreadsheet = {
  getId: () => 'sheet',
  getUrl: () => 'https://docs.google.com/sheet',
  getSheets: () => [...tabs.keys()],
  getSheetByName: (name) => (tabs.has(name) ? sheetHandle(name) : null),
  insertSheet: (name) => {
    tabs.set(name, []);
    return sheetHandle(name);
  },
  deleteSheet: () => {},
};

const script = vm.createContext({
  DriveApp: {
    getFoldersByName: () => iterator([folder]),
    getFileById: fileHandle,
    getRootFolder: () => folder,
  },
  SpreadsheetApp: { create: () => spreadsheet, openById: () => spreadsheet },
  LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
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
  const parameter = Object.fromEntries(url.searchParams);
  if (options.method === 'POST') {
    posts += 1;
    return new Response(script.doPost({ postData: { contents: options.body } }).text);
  }
  // Scripts deployed before the archive existed answer unknown actions with a plain status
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
        files: Object.fromEntries([...files].map(([name, f]) => [name, JSON.parse(f.content)])),
        tabs: Object.fromEntries(tabs),
      })
    );
  })
  .listen(Number(process.env.FAKE_DRIVE_PORT), '127.0.0.1');
