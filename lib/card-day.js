'use strict';

/* Puan kartı bir güne aittir: ertesi gün 0'dan başlar. Gece yarısını geçen atış
   bölünmesin diye kart, son seriden bir saat sonrasına kadar yerinde kalır. */

const QUIET_MS = 60 * 60 * 1000;

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' });
const dayOf = (time) => dayFormat.format(new Date(time));

/** @param {{ ends: Array<{ recordedAt: string }> }} card */
function isFromEarlierDay(card, now = Date.now()) {
  if (!card.ends.length) return false; // boş kart zaten 0'dadır
  return dayOf(card.ends[0].recordedAt) < dayOf(now) && now - new Date(card.ends.at(-1).recordedAt).getTime() >= QUIET_MS;
}

module.exports = { isFromEarlierDay };
