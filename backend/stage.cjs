'use strict';
const fs=require('fs');
fs.mkdirSync('public',{recursive:true});
for(const path of ['index.html','style.css','sculpture.js','mark.svg'])fs.copyFileSync(path,'public/'+path);
console.log('Labs site staged without backend source or migrations.');
