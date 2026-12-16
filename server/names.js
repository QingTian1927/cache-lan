'use strict';
/* Nicknames: up to 16 characters, no control or markup characters, and nothing rude (accents, spacing and look-alike
   digits do not get round the filter). A refused name becomes "Cache <number>". */
const BAD = ['dit', 'djt', 'dmm', 'dcm', 'vcl', 'vkl', 'lon', 'cac', 'buoi', 'deo', 'cave', 'fuck', 'shit', 'bitch', 'dick', 'cunt', 'nigger', 'nigga', 'porn', 'sex', 'rape'];
// words that are harmless with other accents (lớn, các, bưởi, đeo...): only refused with these exact accents
const EXACT = {lon: ['lồn', 'lozn'], cac: ['cặc', 'cak'], buoi: ['buồi'], deo: ['đéo'], dit: ['địt']};
const flat = s => s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/0/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/4|@/g, 'a').replace(/5|\$/g, 's');
function rude(name) {
  const low = name.toLowerCase().normalize('NFC'), words = flat(name).split(/[^a-z]+/).filter(Boolean), solid = words.join('');
  return BAD.some(w => EXACT[w] ? EXACT[w].some(x => low.replace(/[\s._-]/g, '').includes(x)) : w.length > 3 ? solid.includes(w) : words.includes(w) || (words.every(x => x.length === 1) && solid.includes(w)));
}
function cleanName(v) {
  const s = [...String(v ?? '').normalize('NFC').replace(/[\p{C}<>&"'`\\]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 16).join('').trim();
  return s && !rude(s) ? s : 'Cache ' + (100 + Math.floor(Math.random() * 900));
}
module.exports = {cleanName, rude};
