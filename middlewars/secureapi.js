const secureapi = (req, res, next) => {
  if (req.headers.authorization === process.env.API_TOKEN) {
    return next();
  }

  return res.status(401).json({ error: "Authorization Failed" });
};

export default secureapi;
