/* Tabloya (CSV, Google Sheets) yazılan metinler */

/** A text starting with = + - @ would run as a formula in Excel and Google Sheets. Negative numbers and a lone dash stay. */
const asPlainText = (value) => (typeof value === 'string' && /^([=+@\t\r]|-(?![\d.]|$))/.test(value) ? `'${value}` : value);

function csvCell(value) {
  const text = String(asPlainText(value) ?? '');
  return /[",;\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

module.exports = { asPlainText, csvCell };
