const fs = require('fs');
const path = require('path');

fs.mkdirSync(path.resolve(__dirname, '..', '..', 'dist', 'extensions'), { recursive: true });
