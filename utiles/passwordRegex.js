const passwordRegex = (password) => {
  if (typeof password === "string" && Buffer.byteLength(password, "utf8") <= 64 && /^(?=.*[A-Za-z])(?=.*\d).{8,64}$/.test(password)) {
    return true;
  }
  return false;
};

export default passwordRegex;
