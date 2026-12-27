'use strict';
const fs=require('fs');
fs.mkdirSync('public',{recursive:true});
for(const path of ['index.html','style.css','sculpture.js','mark.svg'])fs.copyFileSync(path,'public/'+path);
fs.cpSync('admin','public/admin',{recursive:true});
console.log('Labs site staged without backend source or migrations.');
