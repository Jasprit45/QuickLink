require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const pool = require('../src/config/db');
pool.query(fs.readFileSync(path.join(__dirname, '../migrations/002_alias_length.sql'), 'utf8'))
  .then(() => console.log('Alias column migration complete'))
  .catch(() => { console.error('Alias migration failed'); process.exitCode = 1; })
  .finally(() => pool.end());
