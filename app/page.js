// Small helpers every part of the page uses.
export const $ = id => document.getElementById(id);

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ENTITIES[c]);

export const capitalize = text => text[0].toUpperCase() + text.slice(1);
// "You" in the middle of a sentence.
export const midSentence = name => (name === 'You' ? 'you' : name);
// Redrawing replaces the button that was just pressed, so give the new one the keyboard focus back.
export const refocus = element => element?.focus({ preventScroll: true });
