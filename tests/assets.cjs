/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
// Build an allowlist from regular files, never a path based on a network request.
const assets = new Map(), web = path.resolve(__dirname, '../web');
const types = {'.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.html':'text/html'};
for (const folder of ['', 'vendor/']) {
  for (const f of fs.readdirSync(path.join(web, folder), {withFileTypes:true})) {
    const type = types[path.extname(f.name)];
    if (f.isFile() && type) assets.set('/'+folder+f.name, {type, file:path.join(web, folder, f.name)});
  }
}

function assetFor(pathname) {
  return assets.get(pathname === '/' ? '/index.html' : pathname);
}
function serveAsset(pathname,response) {
  const asset = assetFor(pathname);
  if (!asset) { response.writeHead(404); return response.end(); }
  response.setHeader('Content-Type',asset.type);
  response.end(fs.readFileSync(asset.file));
}
module.exports = {assetFor,serveAsset};
