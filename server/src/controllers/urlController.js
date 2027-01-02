const {createUrl} = require('../models/urlModel');
const { findUrlByCode } = require('../services/urlService');
const { createShortLink } = require('../services/createShortLink');
require('dotenv').config();

const shortenUrl = async(req,res) => {
   try {
    const  {originalUrl, customAlias} = req.body;

    const newUrl = await createShortLink(originalUrl, customAlias, createUrl);


    const short_url = `${process.env.BASE_URL}/${newUrl.short_code}`;

    return res.status(200).json({
        success: true,
        short_url,
        shortCode: newUrl.short_code,
        originalUrl: newUrl.original_url
    });
   } catch (error) {
    console.error('shortenUrl error:', error.message);
    return res.status(error.status === 503 ? 503 : 500).json({
        success: false,
        error: error.status === 503 ? error.message : 'Server error. Please try again.'
    });
   }
}

const redirectUrl = async (req, res) => {
    try {
    const  { code } = req.params;

    const url = await findUrlByCode(code);

    if (!url) return res.status(404).json({ success: false, error: 'Short URL not found' });

    return res.redirect(301, url);

    } catch (error) {
    console.error('redirectUrl error:', error.message);
    return res.status(500).json({
        success: false,
        error: 'Server error. Please try again.'
    });
   }
}


module.exports = {
    shortenUrl,
    redirectUrl
}
