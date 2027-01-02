const RESERVED = new Set(['api', 'health', 'internal', 'admin', 'favicon', 'robots', 'sitemap']);
function validateAlias(req, res, next) {
  const value = req.body.customAlias;
  if (value === undefined) return next();
  if (typeof value !== 'string') return res.status(400).json({success:false, error:'Custom alias must be text.'});
  const alias = value.trim();
  req.body.customAlias = alias;
  if (!alias) return next();
  if (!/^[a-zA-Z0-9_-]{3,20}$/.test(alias)) {
    return res.status(400).json({success:false, error:'Alias must be 3-20 letters, numbers, underscores or hyphens.'});
  }
  if (RESERVED.has(alias.toLowerCase())) return res.status(400).json({success:false, error:'That alias is reserved. Please choose another.'});
  next();
}
module.exports = { validateAlias };
