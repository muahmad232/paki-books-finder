// Upstream domutils 4 removed these re-exports; cheerio-select 2 still uses them.
// All traversal/text operations come from the patched upstream implementation.
module.exports = { ...require('domutils-patched'), ...require('domhandler') };
