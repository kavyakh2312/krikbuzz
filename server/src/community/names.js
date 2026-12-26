import { HttpError } from '../common/errors.js';

/*
 * Whole words only, and short on purpose. The chat's filter refuses real names such as
 * "MC Sharma", "Erik Lund", "Niki Lauda" and "BC United". What gets past this can be reported and hidden.
 */
const ABUSE = new Set(['fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'bitch', 'bastard', 'cunt', 'asshole', 'arsehole', 'whore', 'slut', 'faggot', 'nigger', 'nigga', 'retard', 'rapist', 'madarchod', 'behenchod', 'bhenchod', 'chutiya', 'chutiye', 'bhosdike', 'bhosdi', 'gandu', 'lavda']);
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', '@': 'a', $: 's' };

export function isAbusive(text) {
  const plain = text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return [plain, plain.replace(/[01345@$]/g, (c) => LEET[c])].some((t) => t.split(/[^\p{L}\p{N}]+/u).some((w) => {
    const flat = w.replace(/(.)\1{2,}/g, '$1');
    return ABUSE.has(w) || ABUSE.has(flat);
  }));
}

export function checkNames(fields) {
  for (const [field, text] of fields) if (text && isAbusive(text)) throw new HttpError(422, 'name_refused', `Choose a different ${field}. That one has abusive words.`);
}
