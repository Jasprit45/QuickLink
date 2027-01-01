require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const pool = require('../src/config/db');
pool.query(fs.readFileSync(path.join(__dirname, '../migrations/001_click_batches.sql'), 'utf8'))
  .then(() => console.log('Click batch migration complete'))
  .catch(() => { console.error('Click batch migration failed'); process.exitCode = 1; })
  .finally(() => pool.end());
