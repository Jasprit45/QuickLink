const { generateCode, generateSuffix } = require('../utils/generateCode');

async function createShortLink(originalUrl, alias, insert, code = generateCode, suffix = generateSuffix) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidate = alias ? (attempt === 0 ? alias : `${alias}-${suffix()}`) : code();
    const row = await insert(originalUrl, candidate);
    if (row) return row;
  }
  const error = new Error('Could not allocate a short code. Please try again.');
  error.status = 503;
  throw error;
}
module.exports = { createShortLink };
