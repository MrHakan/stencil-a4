'use strict';
/* The app's files are classic scripts that share one global; load them the same way. */
const path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const file of ['js/path', 'js/plate', 'js/face', 'js/fontfile', 'js/layout', 'js/sheets', 'js/output',
  'fonts/nationalpark', 'fonts/blackops', 'fonts/bigshoulders', 'fonts/saira', 'fonts/sticknobills', 'fonts/emblema', 'fonts/stardos']) {
  require(path.join(root, file + '.js'));
}
module.exports = globalThis.Stencil;
