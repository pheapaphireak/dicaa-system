module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    webAppUrl: process.env.WEB_BASE_URL || ''
  });
};
