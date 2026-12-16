const fs = require('node:fs');
const read = file => fs.readFileSync('work/' + file, 'utf8');
const hk = read('hk.json').replaceAll('<', '\u003c');
const data = 'const raw=' + read('data.json') + ',hk=' + hk + ';';
const html = read('index.part') + '\n' + read('engine.js') + '\n\n' + data + '\n' + read('ui.js') + '\n\n</script></body></html>';
fs.writeFileSync('outputs/Mojian.html', html);
