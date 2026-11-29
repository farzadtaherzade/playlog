const path = require("path");

/** @type {import('next').NextConfig} */
const config = {
  outputFileTracingRoot: __dirname,
  webpack: (c, { webpack }) => {
    c.resolve.alias["@"] = path.resolve(__dirname);
    return c;
  },
};
module.exports = config;
